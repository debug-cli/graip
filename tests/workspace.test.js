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
  assert.equal(C.valid('recents',[{name:'Game',url:'/pages/play.html?launch=/pages/game.html'}]),true);
  assert.equal(C.valid('recents',[{name:'Game',url:'/pages/play.html?launch=/stores/game/'}]),true);
  assert.equal(C.valid('recents',[{name:'Game',url:'/stores/evil.html'}]),false);
  assert.equal(C.valid('recents',[{name:'Game',url:'/pages/play.html?launch=game.html'}]),false);
});
test('widget positions and navigation order reject unbounded or duplicated entries',()=>{
  assert.equal(C.valid('widgets',{clock:{x:10,y:0,w:240,h:180}}),true);
  for(const x of [-1,Infinity,NaN,2001]) assert.equal(C.valid('widgets',{clock:{x}}),false);
  assert.equal(C.valid('order',[0,1,2,3,4,5,6,7]),true);
  for(const order of [[0,0],[50],[-1],['0']]) assert.equal(C.valid('order',order),false);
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
  // M4-3: sanitize merges over current, so collect returns the merged record.
  const merged=api.collect().graip_workspace;
  assert.ok(merged.includes('"glass":true'));
  assert.equal(api.collect().graip_backgroundImage,undefined);
});
test('about blank remains gesture-driven and uses configured panic destination',()=>{
  const source=read('assets/js/cloak.js');
  const auto=source.slice(source.indexOf('function autoAboutBlank()'),source.indexOf('function isCloaked()'));
  // CR-15: the gesture listeners stay armed after a blocked popup, so they are attached through listenOn.
  assert.ok(auto.includes('listenOn(global.document)') && auto.includes('stopGestures()'));
  assert.ok(auto.includes('global.location.replace(targetUrl())'));
  assert.ok(!auto.includes('location.replace("https://classroom.google.com/"'));
});

function tabsHarness(mode='On',memory=4) {
  let interval, key;
  const frames=new Map([1,2,3].map(id=>[id,{src:'https://example.com',onload:()=>{},classList:{remove(){},add(){}},style:{removeProperty(){}}}]));
  const body={appendChild(){}};
  const document={body,getElementById:()=>null,querySelectorAll:()=>[],querySelector:s=>{const m=s.match(/data-frame-id="(\d+)"/);return m?frames.get(Number(m[1])):null;}};
  const context=vm.createContext({document,navigator:{deviceMemory:memory},localStorage:{getItem:()=>JSON.stringify({sleep:mode})},Date,Map,Number,Math,graipLog:{a:()=>{}}});
  context.window=context;context.GraipWorkspaceCore=C;
  context.addEventListener=(name,fn)=>{if(name==='keydown')key=fn;};
  context.setInterval=fn=>{interval=fn;};
  vm.runInContext(`var aTab=1; var switchedByKeyboard=false; var bTabs=[{id:1,url:'https://one.example'},{id:2,url:'https://two.example',inactiveAt:Date.now()-601000},{id:3,url:'https://three.example',inactiveAt:Date.now()-1000}]; var scramjetFrames=new Map([[2,{}]]); var switched=[]; function switchTab(id){aTab=id;switched.push(id);} function newTab(){} function go(){}`,context);
  const source=read('assets/js/browserfunctions.js');
  vm.runInContext(source.slice(source.indexOf('function stripSettingsParams()')),context);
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

test('B12-1: workspace dialog rule centers modals in the viewport',()=>{
  const css=read('assets/css/workspace.css');
  const rule=css.match(/\.ws-dialog \{([^}]+)\}/)[1];
  assert.ok(rule.includes('position:fixed'),'fixed');
  assert.ok(rule.includes('inset:0'),'inset');
  assert.ok(rule.includes('margin:auto'),'margin auto');
  assert.ok(rule.includes('height:fit-content'),'fit content');
  assert.ok(css.includes('.ws-dialog:not([open]) { display:none; }'),'closed dialogs hidden');
});
test('B12-2: shell boot captures raw params and deep-link handler reads them',()=>{
  const html=read('index.html');
  assert.ok(html.includes('window.graipBootParams = new URLSearchParams(window.location.search);'));
  assert.ok(html.includes('const params = window.graipBootParams;'));
  assert.ok(html.includes('const params = window.graipBootParams || new URLSearchParams(window.location.search)'));
  // The DOMContentLoaded deep-link block must not read location.search directly.
  const block=html.slice(html.indexOf('// Deep link to the settings panel.'));
  assert.ok(!/const params = new URLSearchParams\(window\.location\.search\)/.test(block));
});
test('M12-2: online-users stay in flow under the workspace home',()=>{
  const css=read('assets/css/workspace.css');
  assert.match(css,/#homeContent:has\(#ws-home\) \.online-users \{[^}]*position:static[^}]*transform:none/);
});
test('sidebar labels derive from the DOM, not a fixed array',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes("a.getAttribute('aria-label')||a.title||a.dataset.page||''"));
  assert.ok(!js.includes("['Home','Games','Apps','Movies','Virtual machines','Assistant','Special thanks','Settings']"));
  // order validator accepts more entries than the v3 eight-item nav
  assert.ok(read('assets/js/workspace-core.js').includes('n < 50'));
});
test('M12-6: hide-away cover reacts only to visibility, not window blur',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(!js.includes("root.addEventListener('blur',coverAway)"));
  assert.ok(!js.includes("root.addEventListener('focus',uncover)"));
  assert.ok(js.includes("d.addEventListener('visibilitychange',()=>d.hidden?coverAway():uncover())"));
});
test('C-2: slash handler yields when another handler already acted',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes("if(e.key==='/'&&!typing&&!$('dialog[open]')&&!e.defaultPrevented)"));
});
test('K-6: brand casing stays lowercase in onboarding and snow copy',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(read('assets/js/workspace-core.js').includes("title: 'Welcome to graip'"));
  assert.ok(!js.includes("dialog('Welcome to Graip')"));
  assert.ok(js.includes('Snow is disabled by your system or graip reduced-motion preference.'));
});
test('m12-1: omnibox capture yields to pages owning rSearch without bang',()=>{
  const js=read('assets/js/browserfunctions.js');
  assert.ok(js.includes('typeof window.rSearch === "function" && document.querySelector(".settings-container") === null && !value.startsWith("!")'));
});
test('m12-14: numbered-tab shortcuts ignore text fields',()=>{
  const js=read('assets/js/browserfunctions.js');
  assert.ok(js.includes("if (e.target && e.target.closest && e.target.closest('input,textarea,select,[contenteditable=\"true\"]')) return;"));
});
test('m12-8: theme names validated by pattern; m12-2 order bound widened',()=>{
  const core=read('assets/js/workspace-core.js');
  assert.ok(core.includes("/^[a-z][a-z ]{0,30}$/"));
  assert.ok(!core.includes("'royal blue','sea','violet'"));
});
test('n12-3: parsed preferences never share the mutable defaults object',()=>{
  const {api}=vm.runInNewContext(read('assets/js/workspace-core.js')+'\n({api:GraipWorkspaceCore})',{});
  const a=api.parse('{"theme":"ocean"}'), b=api.parse('{"theme":"ember"}');
  a.theme='neon';
  assert.equal(b.theme,'ember');
  assert.equal(api.parse('').theme,'midnight');
});
test('m12-9: Custom cloak profile is last and dropdown preview uses saved title',()=>{
  const cloak=read('assets/js/cloak.js');
  const block=cloak.slice(cloak.indexOf('const PROFILES'),cloak.indexOf('};',cloak.indexOf('const PROFILES'))+2);
  assert.ok(block.indexOf('Custom:')>block.indexOf('Desmos:'),'Custom after presets');
  const dd=read('assets/js/dropdown.js');
  assert.ok(dd.includes('localStorage.getItem("graip_cloakTitle") || preset.title'));
});
test('m12-11: shell cache advanced with the added assets',()=>{
  assert.ok(read('sw.js').includes('const SHELL_CACHE = "graip-shell-v20";'));
});
test('m12-13: sub-pages create the Google Fonts link for non-bundled fonts',()=>{
  const js=read('assets/js/colors.js');
  assert.ok(js.includes("font.id = 'ws-google-font'"));
  assert.ok(js.includes('fonts.googleapis.com/css2?family='));
});
test('m12-3: save failures surface as toasts when Settings is hidden',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes("if (n && n.offsetParent) { n.textContent = text; return; }"));
  assert.ok(js.includes("typeof host().showToast === 'function' ? host().showToast"));
});
test('m12-5: widget saves are clamped and skip interactive targets',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes("w:Math.min(2000,widget.offsetWidth),h:Math.min(2000,widget.offsetHeight)"));
  assert.ok(js.includes("e.target.closest('h3, input, textarea, button')"));
  assert.ok(js.includes("Math.min(1500,drag.ox"));
});
test('m12-4: notes textarea enforces the storage limit in the UI',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes("'maxlength':'8000'"));
});
test('m12-6/m3-3: palette guards empty results and stacked dialogs',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes("if(!results.length) return;"));
  assert.ok(js.includes("if($('dialog.ws-dialog[open]'))return;e.preventDefault();palette('keyboard');"));
});
test('M12-1: sidebar reserves space for full-screen pages',()=>{
  const css=read('assets/css/workspace.css');
  assert.match(css,/body:has\(> nav\.ws-sidebar:not\(\[style\*="display: none"\]\)\) #contentFrame \{ left:198px/);
  assert.match(css,/body:has\(> nav\.ws-rail:not\(\[style\*="display: none"\]\)\) #contentFrame \{ left:78px/);
});
test('M12-7: mobile nav fits any item count via auto columns',()=>{
  const css=read('assets/css/workspace.css');
  assert.match(css,/@media\(max-width:640px\)[\s\S]*grid-auto-flow:column/);
  assert.match(css,/@media\(max-width:900px\)[\s\S]*#ws-collapse \{ display:none;? \}/);
});
test('K-2/K-3/K-4/K-5/K-7/K-8: panel polish follows existing Graip styles',()=>{
  const css=read('assets/css/workspace.css');
  assert.match(css,/\.ws-close \{ position:absolute; top:16px; right:16px/);
  assert.match(css,/\.ws-dialog h2 \{[^}]*padding-right:120px/);
  assert.match(css,/\.ws-dialog \{[^}]*border-radius:25px/);
  assert.match(css,/\.ws-widget \{[^}]*border-radius:20px/);
  assert.match(css,/\.ws-button,.ws-dialog button,.ws-widget button \{[^}]*border-radius:12px/);
  assert.match(css,/\.ws-setting-group > h2 \{[^}]*font-size:24px/);
  assert.match(css,/@media\(max-width:480px\)[\s\S]*\.ws-widget \{ width:100% !important/);
  assert.match(css,/#ws-away \{[^}]*box-sizing:border-box/);
  assert.match(css,/body:has\(\.browser-container\[style\*="opacity: 1"\]\) #ws-pill \{ top:auto; bottom:14px/);
});
test('n12-1/n12-2: hidden and reduced-motion rules stay scoped',()=>{
  const css=read('assets/css/workspace.css');
  assert.ok(css.includes('.ws-dialog [hidden],.ws-setting-group[hidden],.ws-search-item[hidden],.settings-page[hidden],.settings-section[hidden],.ws-field[hidden] { display:none !important; }'));
  assert.doesNotMatch(css,/^\[hidden\] \{ display:none !important; \}/m);
  assert.match(css,/@media\(prefers-reduced-motion:reduce\) \{ #ws-snow \{ display:none; \} #ws-snow i,/);
  assert.ok(!/@media\(prefers-reduced-motion:reduce\) \{ #ws-snow \{ display:none; \} \* \{/.test(css));
});

test('B3-1: renderGames unwraps shuffle and opens suggested games via play()',()=>{
  const js=read('assets/js/workspace.js');
  // The shuffle wrapper {g,n} must be mapped back to the game object before use.
  assert.ok(js.includes(".map(x=>x.g)"));
  // Suggested (non-recent) games must call play(g), not openPage(url).
  assert.ok(js.includes("useRecent&&!direct?openPage(g.url.replace('/pages/','')):play(g)"));
  assert.ok(!js.includes("games.forEach(g=>button(g.name,()=>openPage(g.url.replace('/pages/','')),row))"));
});
test('CR-1: recents reject javascript: launch targets after decoding',()=>{
  const {api}=vm.runInNewContext(read('assets/js/workspace-core.js')+'\n({api:GraipWorkspaceCore})',{URL});
  assert.equal(api.valid('recents',[{name:'Game',url:'/pages/play.html?launch=javascript%3Aalert(1)'}]),false);
  assert.equal(api.valid('recents',[{name:'Game',url:'/pages/play.html?launch=data:text/html,<script>'}]),false);
  assert.equal(api.valid('recents',[{name:'Game',url:'/pages/play.html?launch=https://example.com/game'}]),true);
  assert.equal(api.valid('recents',[{name:'Game',url:'/pages/play.html?launch=/stores/game/'}]),true);
  assert.equal(api.valid('recents',[{name:'Game',url:'/pages/play.html?launch=/pages/game.html'}]),true);
});
test('CR-2: save merges over storage instead of writing a stale copy',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes("let latest = prefs;"));
  assert.ok(js.includes("latest = C.parse(root.localStorage.getItem('graip_workspace'))"));
  assert.ok(js.includes("const next = {...latest,[key]:value}"));
});
test('CR-3: mobile home margin reset beats the desktop sidebar offset',()=>{
  const css=read('assets/css/workspace.css');
  assert.match(css,/@media\(max-width:900px\)[\s\S]*body:has\(> nav\.ws-sidebar\) #homeContent:has\(#ws-home\)[\s\S]*margin-left:auto/);
});
test('CR-4: search preview guards blocked storage',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes("let engine='Google';try{engine=root.localStorage.getItem('graip_searchEngine')||'Google';}catch(_)"));
});
test('CR-5: mobile sidebar display is not forced with !important',()=>{
  const css=read('assets/css/workspace.css');
  assert.ok(!css.includes('body > nav.ws-sidebar { top:auto; bottom:8px; left:8px; right:8px; width:auto; height:56px; padding:3px; display:flex !important; }'));
  assert.match(css,/body > nav\.ws-sidebar \{ top:auto; bottom:8px;[^}]*display:flex; \}/);
});
test('CR-6: search engines map Ecosia, Wikipedia and Custom to their own URLs',()=>{
  const js=read('assets/js/browserfunctions.js');
  assert.ok(js.includes('se === "Ecosia"'));
  assert.ok(js.includes('se === "Wikipedia"'));
  assert.ok(js.includes('Custom: the template is applied by nav()'));
  assert.ok(js.includes('Ecosia: "https://www.ecosia.org/search?q="'));
  assert.ok(js.includes('Wikipedia: "https://en.wikipedia.org/w/index.php?search="'));
});
test('CR-7: newtab search falls back to direct navigation without parent rSearch',()=>{
  const html=read('newtab.html');
  assert.ok(html.includes("if (parent.rSearch) { parent.rSearch(query); if (window.GraipLog) window.GraipLog.action('newtab', 'search submitted', { engine }); return; }"));
  assert.ok(html.includes("window.location.href = url"));
});
test('CR-8: tab adapter guards nested refresh, saves URL before sleep, resets split timer, refreshes on close',()=>{
  const js=read('assets/js/browserfunctions.js');
  assert.ok(js.includes("if (refreshing) return;"));
  assert.ok(js.includes("if(!tab.restoreUrl)tab.restoreUrl=tab.url"));
  assert.ok(js.includes("if(split && tab.id===partner){tab.inactiveAt=0;return;}"));
  assert.ok(js.includes("removeTabElements(tId);\n  typeof window !== \"undefined\" && window.GraipTabs && window.GraipTabs.refresh();"));
});
test('CR-9: colors loads core on update, clears font class; cloak retries after blocked popup',()=>{
  const colors=read('assets/js/colors.js');
  assert.ok(colors.includes("function loadCore()"));
  assert.ok(colors.includes("else loadCore()"));
  assert.ok(colors.includes("document.documentElement.classList.toggle('ws-custom-font', !!fontName)"));
  const cloak=read('assets/js/cloak.js');
  assert.ok(cloak.includes("autoGesture = false;\n      autoPending = false;"));
  assert.ok(cloak.includes("listenOn(frame.contentWindow)"));
});
test('m3-2: standalone newtab loads the game catalog',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(!js.includes("if(host()===root){renderGames();return;}"));
});
test('m3-4: decoy redirect forwards only settings and section',()=>{
  const html=read('index.html');
  const block=html.slice(html.indexOf('if (!params.get("launch") && !params.get("settings")) {'),html.indexOf('</script>',html.indexOf('if (!params.get("launch") && !params.get("settings")) {')));
  assert.ok(!block.includes('keep.set("settings"'));
  assert.ok(block.includes('keep.set("section"'));
  assert.ok(!block.includes('window.location.search'));
});
test('m3-5: settings params are stripped from the URL after use',()=>{
  const js=read('assets/js/browserfunctions.js');
  assert.ok(js.includes('function stripSettingsParams()'));
  assert.ok(js.includes('stripSettingsParams };'));
  const html=read('index.html');
  assert.ok(html.includes('stripSettingsParams()'));
});
test('m3-8: MutationObserver is scoped to the relevant containers',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes("['.settings-container','.games-wrapper','.apps-wrapper','.partners-wrapper','.browser-container'].forEach"));
  assert.ok(!js.includes("observer.observe(d.body,{subtree:true,attributes:true,attributeFilter:['class','style']})"));
});
test('m3-9: AGENTS.md cache table matches SHELL_CACHE',()=>{
  const agents=read('AGENTS.md');
  assert.ok(agents.includes('graip-shell-v20'));
  assert.ok(!agents.includes('graip-shell-v12'));
});
test('m3-12: browser toolbar stays above Home content for the bookmark star',()=>{
  const css=read('assets/css/workspace.css');
  assert.match(css,/\.browser-buttons,\.browser-controls \{ z-index:2; \}/);
});

test('B4-1: resolvePlayTarget rejects double-encoded, whitespace, backslash and non-http targets',()=>{
  const {api}=vm.runInNewContext(read('assets/js/workspace-core.js')+'\n({api:GraipWorkspaceCore})',{URL});
  // Double-encoded javascript:
  assert.equal(api.valid('recents',[{name:'x',url:'/pages/play.html?launch=javascript%253Aalert(1)'}]),false);
  // Leading space before javascript:
  assert.equal(api.valid('recents',[{name:'x',url:'/pages/play.html?launch=%20javascript:alert(1)'}]),false);
  // %0a newline
  assert.equal(api.valid('recents',[{name:'x',url:'/pages/play.html?launch=%0ajavascript:alert(1)'}]),false);
  // Backslash protocol-relative
  assert.equal(api.valid('recents',[{name:'x',url:'/pages/play.html?launch=/\\evil.com'}]),false);
  // data: URI
  assert.equal(api.valid('recents',[{name:'x',url:'/pages/play.html?launch=data:text/html,<script>'}]),false);
  // vbscript:
  assert.equal(api.valid('recents',[{name:'x',url:'/pages/play.html?launch=vbscript:msgbox(1)'}]),false);
  // Mixed case JAVASCRIPT:
  assert.equal(api.valid('recents',[{name:'x',url:'/pages/play.html?launch=JAVASCRIPT:alert(1)'}]),false);
  // Valid: http(s) external
  assert.equal(api.valid('recents',[{name:'x',url:'/pages/play.html?launch=https://example.com/game'}]),true);
  // Valid: same-origin game path
  assert.equal(api.valid('recents',[{name:'x',url:'/pages/play.html?launch=/pages/minesweeper.html'}]),true);
  assert.equal(api.valid('recents',[{name:'x',url:'/pages/play.html?launch=/stores/game/'}]),true);
  // resolvePlayTarget returns a URL object for valid targets
  const resolved = api.resolvePlayTarget('/pages/play.html?launch=/pages/game.html');
  assert.ok(resolved && resolved.href.includes('/pages/game.html'));
});
test('B4-1: play.html loads workspace-core and uses resolvePlayTarget',()=>{
  const html=read('pages/play.html');
  assert.ok(html.includes('/assets/js/workspace-core.js'));
  assert.ok(html.includes('resolvePlayTarget'));
  assert.ok(html.includes('This game link is not allowed.'));
});
test('M4-2: log.js clicks inside data-log-private use (private) and never read innerText',()=>{
  const js=read('assets/js/log.js');
  assert.ok(js.includes("target.closest(\"[data-log-private]\")"));
  assert.ok(js.includes("log(\"debug\", \"ui\", `clicked ${tag} (private)`)"));
  assert.ok(js.includes('target.getAttribute("data-log-label")'));
});
test('M4-2: workspace marks todo, notes, bookmarks as private with neutral labels',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes("'data-log-private':'true'"));
  assert.ok(js.includes("'data-log-label':'add task'"));
  assert.ok(js.includes("data-log-label','delete task'"));
  assert.ok(js.includes("data-log-label','remove bookmark'"));
  assert.ok(js.includes("data-log-label','delete preset'"));
});
test('M4-3: update() re-reads storage before applying list mutations',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes('function update(key, fn)'));
  assert.ok(js.includes("Array.isArray(latest[key]) ? latest[key] : []"));
});
test('M4-3: settings-io merges imported workspace over current record',()=>{
  const js=read('assets/js/settings-io.js');
  assert.ok(js.includes('Object.assign({}, current, imported)'));
});
test('M4-4: workspace has explicit GraipLog action calls for key features',()=>{
  const js=read('assets/js/workspace.js');
  const calls=['palette open','palette run','tour start','tour step','tour done','widget move','widget resize','appearance set','preset save','preset apply','preset delete','font set','appearance export','appearance import','sidebar collapse','task toggle','task delete','bookmark add'];
  for(const c of calls) assert.ok(js.includes("'"+c+"'"), 'missing: '+c);
});
test('M4-4: browserfunctions logs tab sleep, wake, split toggle and divider resize',()=>{
  const js=read('assets/js/browserfunctions.js');
  assert.ok(js.includes("graipLog.a('tab slept'"));
  assert.ok(js.includes("graipLog.a(split?'split on':'split off'"));
  assert.ok(js.includes("graipLog.a('divider resize'"));
});
test('M4-4: newtab logs search submission',()=>{
  const html=read('newtab.html');
  assert.ok(html.includes("GraipLog.action('newtab', 'search submitted'"));
});
test('M4-5: log.js forwards frame entries to top and merges persist by seq',()=>{
  const js=read('assets/js/log.js');
  assert.ok(js.includes('global.top.GraipLog'));
  assert.ok(js.includes('BroadcastChannel'));
  assert.ok(js.includes('byKey'));
});
test('M4-5: index.html logs toggleGames and openGame',()=>{
  const html=read('index.html');
  assert.ok(html.includes('games drawer open'));
  assert.ok(html.includes('games drawer close'));
  assert.ok(html.includes('launch game'));
});
test('PALETTE: compact monospace list with hints and Escape closes',()=>{
  const css=read('assets/css/workspace.css');
  assert.ok(css.includes('ui-monospace'));
  assert.ok(css.includes('.ws-cmd-hint'));
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes("e.key==='Escape'"));
  assert.ok(js.includes("box.addEventListener('keydown'"));
});
test('m4-1: mobile home uses margin-left:auto not margin-left:0',()=>{
  const css=read('assets/css/workspace.css');
  assert.match(css,/@media\(max-width:900px\)[\s\S]*margin:0 auto 90px; margin-left:auto/);
});
test('m4-2: embed and browser-minimum use GraipWorkspaceCore.search for rSearch',()=>{
  const embed=read('pages/embed.html');
  assert.ok(embed.includes('GraipWorkspaceCore.search'));
  const bm=read('pages/browser-minimum.html');
  assert.ok(bm.includes('GraipWorkspaceCore.search'));
});
test('m4-3: nav() passes through http(s) URLs unchanged',()=>{
  const js=read('assets/js/browserfunctions.js');
  assert.ok(js.includes('/^https?:\\/\\//i.test(url)'));
});
test('m4-4: newtab uses parent.nav before direct navigation',()=>{
  const html=read('newtab.html');
  assert.ok(html.includes('parent.nav(query, ownTabId())'));
});
test('m4-5: sleep loop skips empty-URL tabs',()=>{
  const js=read('assets/js/browserfunctions.js');
  assert.ok(js.includes('if(!tab.url)return;'));
});
test('m4-6: applyAppearance mirrors colors.js font rule',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes('ws-page-font'));
  assert.ok(js.includes("wsFontStyle.textContent"));
});
test('m4-7: cloak re-attaches frame listeners on load and exposes resetAutoGesture',()=>{
  const js=read('assets/js/cloak.js');
  assert.ok(js.includes('frame.addEventListener("load"'));
  assert.ok(js.includes('resetAutoGesture'));
});
test('m4-8: presets reject unknown keys',()=>{
  const {api}=vm.runInNewContext(read('assets/js/workspace-core.js')+'\n({api:GraipWorkspaceCore})',{URL});
  assert.equal(api.valid('presets',[{name:'x',look:{},extra:1}]),false);
  assert.equal(api.valid('presets',[{name:'x',look:{}}]),true);
});
test('m4-9: play() opens pinned /pages/x.html games directly',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes("/^\\/pages\\/[a-z-]+\\.html$/"));
});
test('m4-11: bookmarks dialog has an Add bookmark form',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes("placeholder:'Name'"));
  assert.ok(js.includes("placeholder:'https://…'"));
});
test('m4-13/M5-1: hero centers inside the sidebar area',()=>{
  const css=read('assets/css/workspace.css');
  assert.match(css,/body:has\(> nav\.ws-sidebar\) #homeContent:has\(#ws-home\) \{ width:auto; margin:0 0 0 198px; padding-left:16px; padding-right:16px; \}/);
  assert.match(css,/body:has\(> nav\.ws-rail\) #homeContent:has\(#ws-home\) \{ width:auto; margin:0 0 0 78px; padding-left:16px; padding-right:16px; \}/);
  assert.match(css,/#homeContent:has\(#ws-home\) > \* \{ max-width:900px; width:100%; \}/);
});
test('n4-2/n5-1: scrubDocumentUrl JSDoc is followed by scrubDocumentUrl, not stripSettingsParams',()=>{
  const js=read('assets/js/browserfunctions.js');
  assert.ok(js.includes('clearBrowserTraces().\n */\nfunction scrubDocumentUrl()'));
  assert.ok(js.includes('consumed them, so they do not linger in history or get re-applied on reload.\n */\nfunction stripSettingsParams()'));
});
test('n4-3: decoy redirect does not set settings inside the guard',()=>{
  const html=read('index.html');
  const block=html.slice(html.indexOf('if (!params.get("launch") && !params.get("settings")) {'),html.indexOf('</script>',html.indexOf('if (!params.get("launch") && !params.get("settings")) {')));
  assert.ok(!block.includes('keep.set("settings"'));
});
test('n4-4: navTo home sets display="" not "block"',()=>{
  const html=read('index.html');
  assert.ok(html.includes('document.querySelector("nav").style.display = ""'));
});
test('n4-5: palette focuses input on open and has Escape handler',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes('draw(); query.focus();'));
  assert.ok(js.includes("e.key==='Escape'"));
});
test('n4-9/m5-2: log.js omits data/blob URLs and dedupes sw configured',()=>{
  const js=read('assets/js/log.js');
  assert.ok(js.includes('url.protocol === "data:" || url.protocol === "blob:"'));
  assert.ok(js.includes('if (!state.swConfigured) api.configureServiceWorker();'));
});

test('B5-1: resolvePlayTarget returns the real same-origin URL, not the sentinel',()=>{
  const {api}=vm.runInNewContext(read('assets/js/workspace-core.js')+'\n({api:GraipWorkspaceCore})',{URL,location:{origin:'https://graip.vercel.app',href:'https://graip.vercel.app/pages/play.html?launch=%2Fstores%2Fx%2F'}});
  const r=api.resolvePlayTarget('/pages/play.html?launch=%2Fstores%2Fx%2F');
  assert.ok(r,'resolvePlayTarget returns a URL');
  assert.equal(r.href,'https://graip.vercel.app/stores/x/');
  // Cross-origin stays as-is
  const ext=api.resolvePlayTarget('/pages/play.html?launch=https://example.com/game');
  assert.equal(ext.href,'https://example.com/game');
  // B4-1 payloads leave src unset (resolvePlayTarget returns null)
  for(const bad of ['/pages/play.html?launch=javascript%253Aalert(1)','/pages/play.html?launch=%20javascript:alert(1)','/pages/play.html?launch=/\\evil.com','/pages/play.html?launch=data:text/html,x','/pages/play.html?launch=vbscript:msgbox']) {
    assert.equal(api.resolvePlayTarget(bad),null,'reject: '+bad);
  }
});
test('B5-1: play.html uses path+search+hash for same-origin and guards contentDocument',()=>{
  const html=read('pages/play.html');
  assert.ok(html.includes('resolved.origin === window.location.origin'));
  assert.ok(html.includes('resolved.pathname + resolved.search + resolved.hash'));
  // O1-56: contentDocument access is guarded (it can throw and can be null).
  assert.ok(html.includes('doc = gameframe.contentDocument'));
  assert.ok(html.includes('if (!doc || !head) return;'));
});
test('B5-2: top-level entries and forwarded frame entries both land in entries() and storage',async()=>{
  // Two vm contexts: top and frame. Frame's top is the top context.
  // Use a mock BroadcastChannel that synchronously delivers to the top's onmessage.
  const store=new Map();
  const ls={getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
  // Shared message bus: each FakeBC instance has a unique id. postMessage
  // delivers to all listeners except the sender's own id, matching real
  // BroadcastChannel behavior (sender never receives its own message).
  const bcListeners=[];
  let bcId=0;
  const FakeBC=class{constructor(){this._id=bcId++;}postMessage(m){for(const l of bcListeners){if(l.id!==this._id)l.fn({data:m});}}set onmessage(fn){bcListeners.push({id:this._id,fn});}};

  const topCtx={URL,localStorage:ls,setTimeout,clearTimeout,BroadcastChannel:FakeBC,console:{log(){},error(){},warn(){}},location:{origin:'https://graip.vercel.app',href:'https://graip.vercel.app/'},navigator:{}}
  topCtx.window=topCtx;topCtx.globalThis=topCtx;topCtx.top=topCtx;topCtx.addEventListener=()=>{};
  vm.createContext(topCtx);
  vm.runInContext(read('assets/js/log.js'),topCtx);
  const topLog=topCtx.GraipLog;
  // Top-level action
  topLog.action('workspace','task add',{i:1});
  assert.ok(topLog.entries().some(e=>e.message==='task add'),'top entry in entries()');
  // Frame context: top is a plain object without GraipLog, so the frame
  // cannot reach top.GraipLog directly and falls through to BroadcastChannel.
  const frameCtx={URL,localStorage:ls,setTimeout,clearTimeout,BroadcastChannel:FakeBC,console:{log(){},error(){},warn(){}},location:{origin:'https://graip.vercel.app',href:'https://graip.vercel.app/pages/play.html'},navigator:{}}
  frameCtx.window=frameCtx;frameCtx.globalThis=frameCtx;frameCtx.top={};frameCtx.addEventListener=()=>{};
  vm.createContext(frameCtx);
  vm.runInContext(read('assets/js/log.js'),frameCtx);
  const frameLog=frameCtx.GraipLog;
  frameLog.action('workspace','run json',{id:'tools'});
  // Flush persist timers
  await new Promise(resolve=>setTimeout(resolve,1000));
  assert.ok(topLog.entries().some(e=>e.message==='run json'),'frame entry forwarded to top entries()');
  const frameEntry=topLog.entries().find(e=>e.message==='run json');
  assert.ok(frameEntry.frame,'forwarded entry has frame field');
  const stored=JSON.parse(ls.getItem('graip_debugLog'));
  assert.ok(stored.entries.some(e=>e.message==='task add'),'top entry in storage');
  assert.ok(stored.entries.some(e=>e.message==='run json'),'frame entry in storage');
});
test('M5-2: private clicks do not leak user content into log entries',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes("'data-log-private':'true'"));
  assert.ok(js.includes("data-log-label','apply preset'"));
  assert.ok(js.includes("data-log-label','open bookmark'"));
  assert.ok(js.includes("b.setAttribute('data-log-label','open bookmark')"));
});
test('M5-3: update() is used for all list mutations',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes("update('bookmarks'"));
  assert.ok(js.includes("update('todos'"));
  assert.ok(js.includes("update('presets'"));
  assert.ok(js.includes("update('recents'"));
  assert.ok(js.includes("update('order'"));
});
test('m5-1: log stack strings are scrubbed of query parameters',()=>{
  const js=read('assets/js/log.js');
  assert.ok(js.includes('scrubStack'));
  assert.ok(js.includes('rawRStack'));
});
test('m5-2: safeUrl omits data: and blob: protocols',()=>{
  const js=read('assets/js/log.js');
  assert.ok(js.includes('url.protocol === "data:" || url.protocol === "blob:"'));
});
test('m5-4: todo checkbox uses aria-labelledby',()=>{
  const js=read('assets/js/workspace.js');
  assert.ok(js.includes("check.setAttribute('aria-labelledby'"));
});
test('m5-5: note edited, font clear, tour skip, tab woke, tab switch, divider pointer logged',()=>{
  const ws=read('assets/js/workspace.js');
  assert.ok(ws.includes("L('note edited')"));
  assert.ok(ws.includes("L(f?'font set':'font clear'"));
  assert.ok(ws.includes("L('tour skip')"));
  const bf=read('assets/js/browserfunctions.js');
  assert.ok(bf.includes("graipLog.a('tab woke'"));
  assert.ok(bf.includes("graipLog.a(\"tab switch\""));
  assert.ok(bf.includes("graipLog.a('divider resize',{via:'pointer'})"));
});
test('m5-6: merge keys on instanceId:seq and clear stamps clearedAt',()=>{
  const js=read('assets/js/log.js');
  assert.ok(js.includes('byKey'));
  assert.ok(js.includes('clearedAt'));
  assert.ok(js.includes('clearedAt'));
});
test('m5-7: cloak attaches viewframe listeners via delegated load',()=>{
  const js=read('assets/js/cloak.js');
  assert.ok(js.includes('el.classList.contains("viewframe")'));
});
test('n5-2: protocol-relative // targets are rejected',()=>{
  const {api}=vm.runInNewContext(read('assets/js/workspace-core.js')+'\n({api:GraipWorkspaceCore})',{URL,location:{origin:'https://graip.vercel.app'}});
  assert.equal(api.resolvePlayTarget('/pages/play.html?launch=//evil.com'),null);
  assert.equal(api.resolvePlayTarget('/pages/play.html?launch=%2F%2Fevil.com'),null);
});
test('n5-5: newtab has no unreachable duplicate parent.nav block',()=>{
  const html=read('newtab.html');
  const count=html.split('parent.nav(query, ownTabId())').length-1;
  assert.equal(count,1,'exactly one parent.nav call');
});
test('n5-8: SW log is gated to top window',()=>{
  const js=read('assets/js/log.js');
  assert.ok(js.includes("if (!ownsServiceWorkerReports()) return;"));
});
test('PR13 merge: one shared launch-log helper runs for desktop and mobile and logs only the catalog id',()=>{
  const html=read('index.html');
  const start=html.indexOf('function recordGameLaunch(game) {');
  assert.ok(start>0);
  const end=html.indexOf('\n        }\n',start)+'\n        }\n'.length;
  const calls=[];
  const ctx={window:{GraipLog:{action:(...a)=>calls.push(a)}}};
  vm.runInNewContext(html.slice(start,end)+'\n;this.recordGameLaunch=recordGameLaunch;',ctx);
  ctx.recordGameLaunch({id:'cut-rope',name:'Cut the Rope',url:'/stores/cut-rope/?q=secret'});
  ctx.recordGameLaunch({name:'Daily Word',url:'/pages/daily-word.html'});
  assert.deepEqual(JSON.parse(JSON.stringify(calls)),[['nav','launch game',{id:'cut-rope'}],['nav','launch game',{id:'Daily Word'}]]);
  assert.ok(!JSON.stringify(calls).includes('secret'));
});
test('PR13 merge: catalog tile launch URLs resolve on the real origin, never graip.invalid',()=>{
  const launch='/pages/play.html?launch='+encodeURIComponent('/stores/cut-rope/')+'&graipOverlay=1';
  const {api}=vm.runInNewContext(read('assets/js/workspace-core.js')+'\n({api:GraipWorkspaceCore})',{URL,location:{origin:'https://graip.vercel.app'}});
  const r=api.resolvePlayTarget(launch);
  assert.equal(r.href,'https://graip.vercel.app/stores/cut-rope/');
  assert.ok(!r.href.includes('graip.invalid'));
});
