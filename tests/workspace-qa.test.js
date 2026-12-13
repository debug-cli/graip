'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const browser = read('assets/js/browserfunctions.js');
const workspace = read('assets/js/workspace.js');
const css = read('assets/css/workspace.css');
function scrub(query) {
  let result;
  const context = {URL,URLSearchParams,window:{location:{href:'https://graip.test/'+query},history:{replaceState:(_a,_b,url)=>{result=url;}}}};
  vm.runInNewContext(browser.slice(browser.indexOf('function scrubDocumentUrl()'),browser.indexOf('function clearBrowserTraces()'))+'\nscrubDocumentUrl();',context);
  return result;
}
test('boot URL scrubbing preserves plain, named and legacy Settings deep links',()=>{
  assert.equal(scrub('?settings=1'),'/?settings=1');
  assert.equal(scrub('?launch=1&settings=cloaking'),'/?launch=1&settings=cloaking');
  assert.equal(scrub('?launch=1&settings=1&section=proxy'),'/?launch=1&settings=1&section=proxy');
  assert.equal(scrub('?settings=workspace'),'/?settings=workspace');
});
test('URL scrubbing still drops destination URLs and rejects unknown settings sections',()=>{
  assert.equal(scrub('?launch=1&settings=cloaking&url=https://private.example'),'/?launch=1&settings=cloaking');
  assert.equal(scrub('?settings=javascript:alert(1)&section=cloaking'),'/');
  assert.equal(scrub('?settings=1&section=unknown'),'/?settings=1');
});
test('scrubbed URL reaches the named shell section rather than redirecting to start',()=>{
  const html=read('index.html');
  const begin=html.indexOf('            const params = window.graipBootParams',html.indexOf('// one-shot flag set by the settings importer'));
  const end=html.indexOf('\n        })',begin);
  for(const [query,section] of [['?settings=1',undefined],['?launch=1&settings=cloaking','cloaking'],['?settings=workspace','workspace'],['?settings=1&section=proxy','proxy']]){
    let opened=0,selected;
    const href=scrub(query);
    const context={URLSearchParams,window:{location:{search:href.slice(href.indexOf('?')),href},graipBootParams:new URLSearchParams(href.slice(href.indexOf('?')))},toggleSettings:()=>opened++,switchSettingsPage:s=>{selected=s;},navTo:()=>assert.fail('unexpected page navigation')};
    vm.runInNewContext(html.slice(begin,end),context);
    assert.equal(opened,1);assert.equal(selected,section);assert.equal(context.window.location.href,href);
  }
});
test('decoy launch links retain allowlisted Settings parameters only',()=>{
  for(const [query,expected] of [['?settings=cloaking&url=secret','/?launch=1&settings=cloaking'],['?settings=1&section=workspace','/?launch=1&settings=1&section=workspace'],['?settings=invalid','/?launch=1']]){
    const links=[{},{}];const context={URLSearchParams,location:{search:query},document:{querySelectorAll:selector=>{assert.equal(selector,'a[href="/?launch=1"]');return links.map(link=>({setAttribute:(_name,value)=>link.href=value}));}}};
    vm.runInNewContext(read('assets/js/launch-links.js'),context);
    links.forEach(link=>assert.equal(link.href,expected));
  }
  assert.ok(read('start.html').includes('/assets/js/launch-links.js'));
});
function suggestionsHarness(store, parentGames) {
  const requested=[];let renders=0;
  const context={catalogPromise:undefined,root:{localStorage:{getItem:()=>store},fetch:async url=>{requested.push(url);return {ok:true,json:async()=>[{name:'Game',url:'/stores/game'},null,{name:'Incomplete'}]};}},shell:()=>false,host:()=>({graipGames:parentGames}),renderGames:()=>renders++,$:()=>null,el:()=>{}};
  const source=workspace.slice(workspace.indexOf('  function loadSuggestions()'),workspace.indexOf('  function init()'));
  vm.runInNewContext(source+'\nglobalThis.load=loadSuggestions;',context);
  return {context,requested,renders:()=>renders};
}
test('standalone new tab loads a validated local catalog and renders suggestions',async()=>{
  for(const [store,file] of [['Classplay','classplay'],['GN-Math','gn-math'],['https://evil.example','classplay']]){
    const h=suggestionsHarness(store);await h.context.load();
    assert.deepEqual(h.requested,['/assets/json/'+file+'.json']);
    assert.equal(h.context.root.graipGames.length,1);assert.equal(h.renders(),1);
    await h.context.load();assert.equal(h.requested.length,1);
  }
});
test('new tab reuses a ready parent catalog, or fetches if the parent is still empty',async()=>{
  const ready=suggestionsHarness('Classplay',[{name:'Game',url:'/stores/game'}]);await ready.context.load();assert.equal(ready.requested.length,0);assert.equal(ready.renders(),1);
  const pending=suggestionsHarness('Classplay',[]);await pending.context.load();assert.equal(pending.requested.length,1);
});
test('opening drawers hides and makes Home inert, closing restores it',()=>{
  let obscured=false,hasDrawer=false,hasBrowser=false;
  const home={inert:false,classList:{contains:()=>obscured,toggle:(_name,value)=>{obscured=value;}}};
  const context={shell:()=>true,$:selector=>selector==='#homeContent'?home:selector==='.settings-shown'?(hasDrawer?{}:null):(hasBrowser?{}:null)};
  vm.runInNewContext(workspace.slice(workspace.indexOf('  function syncHomeVisibility()'),workspace.indexOf('  let catalogPromise;'))+'\nglobalThis.sync=syncHomeVisibility;',context);
  context.sync();assert.equal(obscured,false);
  hasDrawer=true;context.sync();assert.equal(obscured,true);assert.equal(home.inert,true);
  hasDrawer=false;hasBrowser=true;context.sync();assert.equal(obscured,true);
  hasBrowser=false;context.sync();assert.equal(obscured,false);assert.equal(home.inert,false);
});
test('all workspace dialogs share explicit viewport centering and mobile bounds',()=>{
  const rule=css.match(/\.ws-dialog \{([^}]+)\}/)[1];
  for(const text of ['position:fixed','inset:0','margin:auto','box-sizing:border-box','calc(100vw - 32px)','calc(100dvh - 32px)'])assert.ok(rule.includes(text),text);
  assert.ok(workspace.includes("{class:'ws-dialog','aria-label':title}"));
  assert.ok(css.includes('.ws-dialog button,.ws-button,.ws-widget button { min-height:40px; }'));
});
test('hero and online count stay in flow; search uses flex and shrinking input',()=>{
  assert.match(css,/#homeContent:has\(#ws-home\) \{[^}]*min-height:100dvh[^}]*justify-content:center/);
  assert.match(css,/#homeContent:has\(#ws-home\) \.online-users \{[^}]*position:static; transform:none/);
  assert.match(css,/#newtab-search \{[^}]*display:flex/);
  assert.match(css,/#newtab-search input \{[^}]*min-width:0/);
  assert.match(css,/#newtab-search \{[^}]*display:flex/);
  assert.match(css,/#newtab-search input \{[^}]*height:46px/);
  assert.ok(read('newtab.html').includes('class="ws-button" type="submit"'));
  assert.match(css,/\.toast-container \{[^}]*transform:none/);
  assert.ok(css.includes('width:calc(100% - 32px); margin:0 auto 90px;'));
});
