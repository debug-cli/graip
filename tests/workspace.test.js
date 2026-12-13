'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const C = require('../assets/js/workspace-core.js');
const read = path => fs.readFileSync(require('node:path').join(__dirname,'..',path),'utf8');

test('workspace defaults round trip and invalid storage fails closed',()=>{
  assert.ok(C.validate(C.defaults));
  assert.deepEqual(C.parse(JSON.stringify(C.defaults)),C.defaults);
  for(const raw of ['null','[]','bad','{"unknown":true}','{"masking":4}']) assert.deepEqual(C.parse(raw),C.defaults);
});
test('workspace rejects unknown and prototype keys recursively',()=>{
  for(const raw of ['{"__proto__":{}}','{"advanced":{"--evil":"#ffffff"}}','{"widgets":{"clock":{"evil":1}}}','{"presets":[{"name":"test","look":{"note":"secret"}}]}']) assert.equal(C.validate(JSON.parse(raw)),false);
});
test('workspace bools and enums are strict',()=>{
  assert.equal(C.valid('glass','yes'),false);
  for(const look of ['Existing','Dark','Light','System']) assert.equal(C.valid('look',look),true);
  for(const key of ['sleep','look','background']) assert.equal(C.valid(key,'unexpected'),false);
});
test('search templates require http(s) and placeholder; URL encoding is not interpolated as code',()=>{
  for(const s of ['javascript:%s','data:text/html,%s','https://example.com/','//example.com/?q=%s']) assert.equal(C.valid('searchTemplate',s),false);
  assert.equal(C.search('hello world','Custom','https://example.com/?q=%s&again=%s'),'https://example.com/?q=hello%20world&again=hello%20world');
  assert.equal(C.search('a&b','Custom','javascript:%s'),C.search('a&b','Google'));
});
test('all required search engines resolve query safely',()=>{
  for(const name of ['Google','Bing','DuckDuckGo','Brave','Startpage','Ecosia','Wikipedia']) {
    assert.ok(C.url(C.search('hello world',name)));
    assert.ok(C.search('hello world',name).includes('hello%20world'));
  }
});
test('generated dark and light palettes cover every existing theme variable',()=>{
  for(const light of [false,true]) {
    const palette=C.palette('#ab8def',light);
    assert.deepEqual(Object.keys(palette),C.variables);
    assert.equal(palette['--accent'],'#ab8def');
    assert.ok(Object.values(palette).every(v=>/^#[0-9a-f]{6}$/.test(v)));
    assert.notEqual(palette['--bg'],palette['--text']);
  }
  assert.throws(()=>C.palette('red; url(evil)',false));
});
test('advanced editors accept colors only, never CSS expressions or URLs',()=>{
  assert.equal(C.valid('advanced',{'--bg':'#aabbcc88'}),true);
  for(const value of ['red','url(https://evil.example)','var(--evil)','#fff']) assert.equal(C.valid('advanced',{'--bg':value}),false);
});
test('share code includes theme preferences only and rejects user data',()=>{
  const look={look:'System',accent:'#112233',font:'Space Mono',background:'Image'};
  assert.deepEqual(C.decode(C.encode(look)),look);
  assert.throws(()=>C.encode({note:'private'}));
  assert.throws(()=>C.encode({bookmarks:[]}));
  assert.throws(()=>C.decode(btoa(JSON.stringify({format:'graip-look',look:{image:'secret'}}))));
  for(const value of ['not base64','A'.repeat(17000),btoa('{"format":"other","look":{}}')]) assert.throws(()=>C.decode(value));
});
test('bookmarks, tasks and notes are bounded and structurally validated',()=>{
  assert.equal(C.valid('bookmarks',[{name:'Example',url:'https://example.com/'}]),true);
  assert.equal(C.valid('bookmarks',[{name:'Oops',url:'javascript:alert(1)'}]),false);
  assert.equal(C.valid('bookmarks',Array(51).fill({name:'X',url:'https://example.com'})),false);
  assert.equal(C.valid('todos',[{text:'test',done:true}]),true);
  assert.equal(C.valid('todos',[{text:'test',done:'true'}]),false);
  assert.equal(C.valid('note','a'.repeat(8001)),false);
});
test('recents allow only the internal game launcher or http(s)',()=>{
  assert.equal(C.valid('recents',[{name:'Game',url:'/pages/play.html?launch=game.html'}]),true);
  assert.equal(C.valid('recents',[{name:'Game',url:'/stores/evil.html'}]),false);
});
test('widget positions and navigation order reject unbounded or duplicated entries',()=>{
  assert.equal(C.valid('widgets',{clock:{x:10,y:0,w:240,h:180}}),true);
  for(const x of [-1,Infinity,NaN,2001]) assert.equal(C.valid('widgets',{clock:{x}}),false);
  assert.equal(C.valid('order',[0,1,2,3,4,5,6,7]),true);
  for(const order of [[0,0],[8],[-1],['0']]) assert.equal(C.valid('order',order),false);
});
test('favicon validation allows web and raster data images, not scripts or SVG',()=>{
  assert.equal(C.icon('https://example.com/favicon.ico'),true);
  assert.equal(C.icon('data:image/png;base64,aGVsbG8='),true);
  for(const value of ['javascript:alert(1)','data:text/html;base64,aA==','data:image/svg+xml;base64,aA==','//example.com']) assert.equal(C.icon(value),false);
});
test('sleep Auto needs a reported memory value of 4 GB or lower',()=>{
  for(const memory of [undefined,8,16]) assert.equal(C.shouldSleep('Auto',memory),false);
  for(const memory of [1,2,4]) assert.equal(C.shouldSleep('Auto',memory),true);
  assert.equal(C.shouldSleep('On',undefined),true);
  assert.equal(C.shouldSleep('Off',1),false);
});
test('masking is reversible from originals, preserves length and leaves level zero untouched',()=>{
  const original='Appearance and Bookmarks';
  assert.equal(C.mask(original,0),original);
  for(const level of [1,2,3]) {assert.equal(C.mask(original,level).length,original.length);assert.notEqual(C.mask(original,level),original);}
});
test('workspace modules tolerate an absent DOM',()=>{
  const context=vm.createContext({});
  vm.runInContext(read('assets/js/workspace-core.js'),context);
  assert.doesNotThrow(()=>vm.runInContext(read('assets/js/workspace.js'),context));
});
test('settings allowlist validates workspace imports and excludes binary image payloads',()=>{
  const values=new Map();
  const context=vm.createContext({URL,localStorage:{getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)}});
  vm.runInContext(read('assets/js/workspace-core.js'),context);
  vm.runInContext(read('assets/js/settings-io.js'),context);
  const api=context.GraipSettings;
  const entry=api.SCHEMA.find(x=>x.key==='graip_workspace');
  assert.equal(api.sanitize(entry,JSON.stringify({glass:true,background:'Image'})).ok,true);
  for(const value of [{image:'binary'},{backgroundImage:'data:image/png;base64,aA=='},{masking:7},{presets:[{name:'oops',look:{note:'private'}}]}]) assert.equal(api.sanitize(entry,JSON.stringify(value)).ok,false);
  values.set('graip_workspace',JSON.stringify({glass:true}));
  values.set('graip_backgroundImage','not exported');
  assert.equal(api.collect().graip_workspace,'{"glass":true}');
  assert.equal(api.collect().graip_backgroundImage,undefined);
});
test('about blank remains gesture-driven and uses configured panic destination',()=>{
  const source=read('assets/js/cloak.js');
  const auto=source.slice(source.indexOf('function autoAboutBlank()'),source.indexOf('function isCloaked()'));
  assert.ok(auto.includes('addEventListener("click"'));
  assert.ok(auto.includes('global.location.replace(targetUrl())'));
  assert.ok(!auto.includes('location.replace("https://classroom.google.com/"'));
});

function tabsHarness(mode='On',memory=4) {
  let interval, key;
  const frames=new Map([1,2,3].map(id=>[id,{src:'https://example.com',onload:()=>{},classList:{remove(){},add(){}},style:{removeProperty(){}}}]));
  const body={appendChild(){}};
  const document={body,getElementById:()=>null,querySelectorAll:()=>[],querySelector:s=>{const m=s.match(/data-frame-id="(\d+)"/);return m?frames.get(Number(m[1])):null;}};
  const context=vm.createContext({document,navigator:{deviceMemory:memory},localStorage:{getItem:()=>JSON.stringify({sleep:mode})},Date,Map,Number,Math});
  context.window=context;context.GraipWorkspaceCore=C;
  context.addEventListener=(name,fn)=>{if(name==='keydown')key=fn;};
  context.setInterval=fn=>{interval=fn;};
  vm.runInContext(`var aTab=1; var bTabs=[{id:1,url:'https://one.example'},{id:2,url:'https://two.example',inactiveAt:Date.now()-601000},{id:3,url:'https://three.example',inactiveAt:Date.now()-1000}]; var scramjetFrames=new Map([[2,{}]]); var switched=[]; function switchTab(id){aTab=id;switched.push(id);} function newTab(){} function go(){}`,context);
  const source=read('assets/js/browserfunctions.js');
  vm.runInContext(source.slice(source.indexOf('/* Shell-facing adapter:')),context);
  return {context,frames,run:()=>interval(),key:e=>key(e)};
}
test('sleep timer unloads only eligible background frames and deregisters Scramjet state',()=>{
  const h=tabsHarness();h.run();
  assert.equal(h.frames.get(1).src,'https://example.com');
  assert.equal(h.frames.get(2).src,'about:blank');
  assert.equal(h.frames.get(2).onload,null);
  assert.equal(h.frames.get(3).src,'https://example.com');
  assert.equal(h.context.bTabs[1].sleeping,true);
  assert.equal(h.context.scramjetFrames.has(2),false);
});
test('Off and Auto on high-memory or unknown devices never unload frames',()=>{
  for(const [mode,memory] of [['Off',2],['Auto',8],['Auto',undefined]]) {const h=tabsHarness(mode,memory);if(memory===undefined)delete h.context.navigator.deviceMemory;h.run();assert.equal(h.frames.get(2).src,'https://example.com');}
});
test('tab number keys choose numbered and last tabs without inventing absent tabs',()=>{
  const h=tabsHarness();let prevented=0;const event=key=>({key,ctrlKey:true,preventDefault(){prevented++;}});
  h.key(event('2'));assert.equal(h.context.aTab,2);
  h.key(event('9'));assert.equal(h.context.aTab,3);
  h.key(event('8'));assert.equal(h.context.aTab,3);
  assert.equal(prevented,2);
});

test('custom disguise rejects unsafe fields and never logs the user-entered title',()=>{
  const values=new Map([['decoy','Custom'],['graip_workspace',JSON.stringify({disguiseTitle:'My private title',disguiseIcon:'javascript:alert(1)'})]]);
  const logs=[];
  const context=vm.createContext({URL,localStorage:{getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)},GraipLog:{debug:(...args)=>logs.push(args)},document:{title:'graip',querySelector:()=>null}});
  vm.runInContext(read('assets/js/cloak.js'),context);
  const profile=context.GraipCloak.applyCloak('Custom');
  assert.equal(profile.title,'My private title');
  assert.equal(profile.icon,'https://docs.google.com/favicon.ico');
  assert.equal(context.document.title,'My private title');
  assert.ok(!JSON.stringify(logs).includes('My private title'));
});
test('auto cover schedules one first-click attempt and never redirects on a blocked popup',()=>{
  const values=new Map([['graip_autoAB','yes']]);let handler,opens=0,redirects=0,listeners=0;
  const context=vm.createContext({URL,localStorage:{getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)},document:{addEventListener:(name,fn)=>{assert.equal(name,'click');listeners++;handler=fn;}},open:()=>{opens++;return null;},location:{replace:()=>redirects++}});
  vm.runInContext(read('assets/js/cloak.js'),context);
  context.GraipCloak.autoAboutBlank();context.GraipCloak.autoAboutBlank();
  assert.equal(listeners,1);assert.equal(opens,0);
  handler();assert.equal(opens,1);assert.equal(redirects,0);
});
test('shared color bootstrap tolerates missing document and storage',()=>{
  assert.doesNotThrow(()=>vm.runInNewContext(read('assets/js/colors.js'),{}));
  assert.doesNotThrow(()=>vm.runInNewContext(read('assets/js/colors.js'),{document:{getElementById:()=>null}}));
});
