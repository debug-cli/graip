/* Progressive shell additions. No proxy dependencies and no user-content logging. */
(function (root) {
  'use strict';
  const C = root.GraipWorkspaceCore, d = root.document;
  if (!C || !d || !d.addEventListener || !root.addEventListener) return;
  let prefs;
  try { prefs = C.parse(root.localStorage.getItem('graip_workspace')); } catch (_) { prefs = C.parse(''); }
  // R8-04: rewrite a stored Icon rail value once, so it is not kept around.
  try { const migrated = C.migrateRaw(root.localStorage.getItem('graip_workspace')); if (migrated) root.localStorage.setItem('graip_workspace', migrated); } catch (_) { /* blocked storage */ }
  // O1-02: recorded on every load (not only the first run), so "returning" stays accurate.
  let welcome = { returning: false, title: 'Welcome to graip' };
  try { welcome = C.welcomeState(root.localStorage, root.sessionStorage, Date.now()); } catch (_) { /* plain title */ }
  const $ = s => d.querySelector(s);
  const $$ = s => [...d.querySelectorAll(s)];
  const shell = () => !!$('.settings-container');
  const host = () => { try { return !shell() && root.parent !== root && root.parent.GraipWorkspace ? root.parent : root; } catch (_) { return root; } };
  function save(key,value) {
    if (!C.valid(key,value)) return false;
    // Re-read storage so a save in this tab merges over another tab's update
    // instead of writing a stale copy that wipes notes, tasks or bookmarks.
    let latest = prefs;
    try { latest = C.parse(root.localStorage.getItem('graip_workspace')); } catch (_) { /* keep cached */ }
    const next = {...latest,[key]:value};
    if (JSON.stringify(next).length > 48000) { status('Workspace storage limit reached. Remove some saved items first.'); return false; }
    try { root.localStorage.setItem('graip_workspace',JSON.stringify(next)); prefs = next;
      if(key==='theme' && root.localStorage.getItem('graip_theme')!==value){
        root.localStorage.setItem('graip_theme',value);
        const link=$('#css-theme-link');if(link)link.href=value==='default'?'/assets/css/colors.css':'/assets/css/themes/'+value+'.css';
        d.dispatchEvent(new CustomEvent('themeUpdated',{detail:value}));
      }
      return true; }
    catch (_) { status('Preferences could not be saved. Device storage may be full or unavailable.'); return false; }
  }
  // M4-3: read-modify-write for list mutations so a stale tab does not wipe
  // another tab's recent changes.
  function update(key, fn) {
    let latest = prefs;
    try { latest = C.parse(root.localStorage.getItem('graip_workspace')); } catch (_) { /* keep cached */ }
    const current = Array.isArray(latest[key]) ? latest[key] : [];
    const value = fn(current);
    return save(key, value);
  }
  function el(tag,text,attrs={}) {
    const node = d.createElement(tag);
    if (text !== null && text !== undefined) node.textContent = text;
    Object.entries(attrs).forEach(([k,v]) => node.setAttribute(k,v));
    return node;
  }
  function button(text,fn,parent) { const b = el('button',text,{type:'button',class:'ws-button'}); b.onclick = fn; if (parent) parent.append(b); return b; }
  // R9-03: an icon-only button for the browser bar, styled like the fullscreen, devtools and home buttons
  function iconButton(icon,fn,parent) { const b = button('',fn,parent); b.classList.add('ws-icon-button'); b.append(el('i',null,{class:icon,'aria-hidden':'true'})); return b; }
  function status(text) {
    const n = $('#ws-status');
    if (n && n.offsetParent) { n.textContent = text; return; }
    const toast = typeof host().showToast === 'function' ? host().showToast : (typeof root.showToast === 'function' ? root.showToast : null);
    if (toast) toast('error', text, 'fas fa-exclamation-triangle'); else if (n) n.textContent = text;
  }
  // M4-4: content-free action logging. Never log typed text, names or URLs.
  const L = (m, d) => { if (root.GraipLog && root.GraipLog.action) root.GraipLog.action('workspace', m, d); };
  // P6-1: palette ids may be game URLs; keep the path only, never a query.
  const paletteId = v => String(v == null ? '' : v).split(/[?#]/, 1)[0].slice(0, 80);
  // O1-06: one check for every animation in this file (class, OS setting, or no WAAPI).
  function motionOff() {
    const html = d.documentElement;
    if (html && (html.classList.contains('reduce-motion') || html.classList.contains('graip-reduced-motion'))) return true;
    return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  // O1-03: closing animates out (dialog opacity/scale plus the blur layer's opacity),
  // then really closes. A second request while closing is ignored; Reduced Motion closes at once.
  function closeDialog(box) {
    if (!box.open || box.dataset.closing === '1') return;
    if (motionOff() || typeof box.animate !== 'function') { box.close(); return; }
    box.dataset.closing = '1';
    box.classList.add('ws-closing');
    // 70% of the enter time (--dur-m 240 ms) with --ease-in, per the animation spec.
    const exit = box.animate(
      [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.97)' }],
      { duration: 168, easing: 'cubic-bezier(0.3,0,0.8,0.15)', fill: 'forwards' }
    );
    const finish = () => { box.dataset.closing = ''; box.classList.remove('ws-closing'); box.close(); };
    exit.onfinish = finish;
    exit.oncancel = finish;
  }
  function dialog(title) {
    const box = el('dialog',null,{class:'ws-dialog','aria-label':title});
    box.append(el('h2',title));
    const close = button('Close · Esc',() => closeDialog(box),box); close.classList.add('ws-close');
    const previous = d.activeElement;
    box.addEventListener('close',() => { box.remove(); previous && previous.isConnected && previous.focus(); });
    // Escape is a cancel event; route it through the same animated close.
    box.addEventListener('cancel',(e) => { e.preventDefault(); closeDialog(box); });
    d.body.append(box); box.showModal(); return box;
  }
  function field(parent,label,control) { const row = el('label',null,{class:'ws-field'}); row.append(el('span',label),control); parent.append(row); return control; }
  // R8-06 / CR-38: a Settings switch is built by the shared renderer and mounted through a slot.
  // The row is a div, not a label, so the switch label is not nested inside another label.
  function switchField(parent,label,id,checked,onChange) {
    const sw = C.buildSwitch(root.document,{id,label,checked,onChange});
    const row = el('div',null,{class:'ws-field ws-field-switch'});
    const text = el('label',label,{for:id});
    const slot = el('div',null,{class:'graip-toggle-slot','data-slot':id});
    slot.append(sw.label);
    row.append(text,slot);
    parent.append(row);
    return sw.input;
  }
  function input(type,value) { const n = el('input',null,{type}); n.value = value; return n; }
  // R9-06: Liquid Glass presets and sliders. Each control reads the stored tuning, is disabled with a
  // visible reason when the glass is off or gated, and writes through GraipLiquid.setTuning (values logged).
  function liquidTuning(g,toggle){
    const api=root.GraipLiquid; if(!api||!api.setTuning||!api.tuning) return;
    const names={low:'Low (Chromebook)',balanced:'Balanced',high:'High',custom:'Custom'};
    const preset=el('select',null,{id:'ws-liquid-preset','aria-label':'Liquid Glass preset'});
    Object.keys(names).forEach(k=>preset.append(el('option',names[k],{value:k})));
    field(g,'Performance preset',preset);
    const rows=[['transparency','Transparency (lower adds tint)',0,100],['blur','Blur (px)',0,40],['refraction','Refraction strength',0,100]];
    const sliders={};
    rows.forEach(([k,label,min,max])=>{
      const r=input('range','');r.min=String(min);r.max=String(max);r.step='1';r.id='ws-liquid-'+k;r.setAttribute('aria-label',label);
      field(g,label,r);sliders[k]=r;
      r.addEventListener('input',()=>{api.setTuning(k,Number(r.value));sync();});
    });
    preset.addEventListener('change',()=>{api.setTuning('preset',preset.value);sync();});
    const note=el('p','',{id:'ws-liquid-tune-note',class:'ws-note'});
    g.append(note);
    function sync(){
      const t=api.tuning();const why=api.tuningReason();const off=!!why;
      // Low is the static style: blur and refraction have no live effect there, so their sliders are disabled.
      const low=t.preset==='low';
      preset.value=t.preset;
      rows.forEach(([k])=>{sliders[k].value=String(t[k]);sliders[k].disabled=off||(low&&k!=='transparency');});
      preset.disabled=off;
      const lowNote=low&&!off?'Low uses the static look: no live blur or refraction, so those sliders are off. Transparency still applies. Choose Balanced, High or Custom to use them.':'';
      note.textContent=why||lowNote;note.hidden=!(why||lowNote);
    }
    if(toggle)toggle.addEventListener('change',sync);
    sync();
  }
  function select(values,value) { const n = el('select'); values.forEach(v => n.append(el('option',v,{value:v}))); n.value = value; return n; }
  function setting(parent,key,label,options) {
    let n;
    if (typeof prefs[key] === 'boolean') { n = switchField(parent,label,'ws-setting-'+key,prefs[key]); }
    else if (options) n = select(options,prefs[key]);
    else n = input(['accent','backgroundColor'].includes(key) ? 'color' : ['density','masking'].includes(key) ? 'range' : 'text',prefs[key]);
    if (key === 'density') { n.min=5; n.max=100; }
    if (key === 'masking') { n.min=0; n.max=3; }
    n.onchange = () => {
      const value = n.type === 'checkbox' ? n.checked : n.type === 'range' ? Number(n.value) : n.value;
      n.setCustomValidity(C.valid(key,value) ? '' : 'Please enter a valid value.');
      if (!n.reportValidity() || !save(key,value)) return;
      L('appearance set',{key});
      applyAppearance(); renderHome();
      if (key === 'hideAway' && !value) uncover();
    };
    if (typeof prefs[key] !== 'boolean') field(parent,label,n);
    return n;
  }
  function openSettings(section) {
    const w = host(); if (w !== root) return w.GraipWorkspace.openSettings(section);
    if (typeof root.hideBrowser === 'function') root.hideBrowser();
    const holder = $('.settings-container');
    if (!holder) return;
    if (holder.classList.contains('settings-hidden') && typeof root.toggleSettings === 'function') root.toggleSettings();
    if (typeof root.switchSettingsPage === 'function') root.switchSettingsPage(section);
  }
  // R10-01: a newtab window has no navTo/rSearch of its own. A first-party page (/pages/...) loads
  // in this frame. It must not go through the parent's nav() or rSearch(): both treat the path as
  // a web address (they add https:// and send it through the proxy), so the page never opens.
  function navigateFromNewtab(target) {
    try { if (root.location) { root.location.href = target; return true; } } catch (_) { /* navigation blocked */ }
    return false;
  }
  function openPage(page) {
    const w = host(); if (w !== root) return w.GraipWorkspace.openPage(page);
    // Only a newtab (no shell navigation of its own) takes this path. The main shell keeps navTo().
    if (!root.navTo && !root.toggleGames && !root.toggleApps && typeof root.localStorage !== 'undefined') {
      // R10-22: the query and hash of a page (play.html?launch=...) stay after the .html extension.
      const bare = String(page).replace(/^\/?pages\//, '');
      const cut = bare.search(/[?#]/);
      const name = cut === -1 ? bare : bare.slice(0, cut);
      const rest = cut === -1 ? '' : bare.slice(cut);
      const target = '/pages/' + name.replace(/\.html$/, '') + '.html' + rest;
      if (navigateFromNewtab(target)) return;
      if (root.location && root.parent === root) root.location.href = target;
      return;
    }
    if (typeof root.hideBrowser === 'function') root.hideBrowser();
    $$('.settings-shown').forEach(n => { const toggle = { 'settings-container':'toggleSettings','games-wrapper':'toggleGames','apps-wrapper':'toggleApps' }; Object.keys(toggle).forEach(k => { if(n.classList.contains(k) && root[toggle[k]]) root[toggle[k]](); }); });
    if (page === 'games' && root.toggleGames) root.toggleGames();
    else if (page === 'apps' && root.toggleApps) root.toggleApps();
    else if (root.navTo) root.navTo(page);
  }
  // Plain text becomes a search URL first, the same way the newtab search form does, so a typed
  // query is never used as a page address.
  function resolveQuery(text) {
    const value = String(text || '').trim();
    if (!value) return '';
    if (/^https?:\/\//i.test(value)) return value;
    if (!value.includes('.') || value.includes(' ')) {
      const core = root.GraipWorkspaceCore;
      const engine = (() => { try { return root.localStorage.getItem('graip_searchEngine') || 'Google'; } catch (_) { return 'Google'; } })();
      const custom = core ? core.parse((() => { try { return root.localStorage.getItem('graip_workspace'); } catch (_) { return null; } })()).searchTemplate : undefined;
      return core ? core.search(value, engine, custom) : 'https://www.google.com/search?q=' + encodeURIComponent(value);
    }
    return 'https://' + value;
  }
  function browse(url) {
    const w=host();
    if (typeof w.rSearch === 'function') { w.rSearch(url); return; }
    const target = resolveQuery(url);
    if (!target) return;
    if (navigateFromNewtab(target)) return;
    if (root.location) root.location.href = target;
  }
  function bookmarks() {
    const w=host(); if(w !== root) return w.GraipWorkspace.bookmarks();
    const box=dialog('Bookmarks');
    const list=el('div',null,{'data-log-private':'true'}); box.append(list);
    function draw() { list.replaceChildren(); if(!prefs.bookmarks.length) list.append(el('p','No bookmarks yet. Add one with the form below or the toolbar star.')); prefs.bookmarks.forEach((b,i) => { const row=el('div',null,{class:'ws-row'}); const open=button(b.name,() => { box.close(); browse(b.url); },row); open.setAttribute('data-log-label','open bookmark'); const rm=button('Remove',() => { L('bookmark remove'); const rmUrl=b.url; update('bookmarks',l=>l.filter(x=>x.url!==rmUrl)); draw(); },row); rm.setAttribute('data-log-label','remove bookmark'); list.append(row); }); }
    // m4-11: Add bookmark form so standalone /newtab.html can save without a visible star.
    const bn=el('input',null,{type:'text',placeholder:'Name',maxlength:'160','aria-label':'Bookmark name'});
    const bu=el('input',null,{type:'url',placeholder:'https://…',maxlength:'2048','aria-label':'Bookmark URL'});
    const addRow=el('div',null,{class:'ws-row'}); addRow.append(bn,bu);
    const addBtn=button('Add',()=>{ const b={name:bn.value.trim(),url:bu.value.trim()}; if(!C.valid('bookmarks',[b])){ bu.setCustomValidity('Enter an http or https URL and a name of at most 160 characters.'); bu.reportValidity(); return; } if(update('bookmarks',l=>[...l,b].slice(-50))){ L('bookmark add'); bn.value=''; bu.value=''; draw(); } },addRow);
    addBtn.setAttribute('data-log-label','add bookmark');
    box.append(addRow);
    draw();
  }
  function addBookmark() {
    const current=root.GraipTabs && root.GraipTabs.current();
    const box=dialog('Add bookmark');
    const name=field(box,'Name',input('text',current && current.title || d.title));
    const url=field(box,'URL',input('url',current && current.url || root.location.href));
    button('Cancel',()=>box.close(),box);
    button('Save',()=>{ const b={name:name.value.trim(),url:url.value.trim()}; if (!C.valid('bookmarks',[b])) { url.setCustomValidity('Enter an http or https URL and a name of at most 160 characters.'); url.reportValidity(); return; } if(update('bookmarks',l=>[...l,b].slice(-50))){ L('bookmark add'); box.close(); } },box);
    name.focus();
  }
  function palette(via) {
    const box=dialog('Command palette');
    L('palette open',{via:via||'button'});
    const query=field(box,'Search pages, settings, games or the web',input('search',''));
    const list=el('div',null,{role:'listbox','aria-label':'Commands','data-log-private':'true'}); box.append(list);
    let index=0, results=[];
    const pages=['home?launch=1','games','apps','movies','vms','assistant','tools','minesweeper','daily-word'];
    function draw() {
      const q=query.value.toLowerCase().trim();
      results=pages.map(p=>({id:p.split('?')[0],name:p.split('?')[0],hint:'open',run:()=>openPage(p)}));
      $$('.settings-section').forEach(n=>results.push({id:n.dataset.target,name:'Settings: '+n.textContent.trim(),hint:'settings',run:()=>openSettings(n.dataset.target)}));
      results.push({id:'bookmarks',name:'Bookmarks',hint:'dialog',run:bookmarks});
      (root.graipGames || []).forEach(g=>{ if(g && g.name && g.url) results.push({id:g.url,name:g.name,hint:'game',run:()=>play(g)}); });
      results=results.filter(r=>r.name.toLowerCase().includes(q)).slice(0,30);
      if(q) results.push({id:'web-search',name:'Search the web for '+query.value,hint:'search',run:()=>browse(query.value)});
      index=0; paint();
    }
    function paint() { list.replaceChildren(); results.forEach((r,i)=>{ const b=button(r.name,()=>{L('palette run',{kind:r.hint||'search',id:paletteId(r.id)});box.close();r.run();},list); b.setAttribute('role','option'); b.setAttribute('aria-selected',String(i===index)); b.id='ws-command-'+i; b.setAttribute('data-log-label','palette '+(r.hint||'web search')); if(r.hint){const hint=el('span',r.hint,{class:'ws-cmd-hint'});b.append(hint);} }); query.setAttribute('aria-activedescendant','ws-command-'+index); const active=list.children[index]; active && active.scrollIntoView({block:'nearest'}); }
    query.setAttribute('role','combobox'); query.setAttribute('aria-expanded','true'); list.id='ws-commands'; query.setAttribute('aria-controls',list.id);
    query.oninput=draw;
    query.onkeydown=e=>{ if(e.key==='ArrowDown'||e.key==='ArrowUp'){ if(!results.length) return; e.preventDefault();index=(index+(e.key==='ArrowDown'?1:-1)+results.length)%results.length;paint();} else if(e.key==='Enter' && results[index]){e.preventDefault();L('palette run',{kind:results[index].hint||'search',id:paletteId(results[index].id)});box.close();results[index].run();} };
    draw(); query.focus();
    box.addEventListener('keydown',e=>{ if(e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); box.close(); } });
  }
  let objectUrl, backgroundToken=0;
  function imageStore(mode,file) {
    return new Promise((resolve,reject)=>{
      if(!root.indexedDB) return reject(Error('IndexedDB is unavailable'));
      const request=root.indexedDB.open('graip-background',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('images');
      request.onerror=()=>reject(Error('Could not open image storage'));
      request.onsuccess=()=>{const db=request.result,tx=db.transaction('images',mode==='get'?'readonly':'readwrite'),store=tx.objectStore('images'); const r=mode==='get'?store.get('home'):mode==='delete'?store.delete('home'):store.put(file,'home'); let value; r.onsuccess=()=>{value=r.result;}; tx.oncomplete=()=>{db.close();resolve(value);};tx.onerror=()=>{db.close();reject(Error('Could not store background image'));};};
    });
  }
  function applyAppearance() {
    const html=d.documentElement;
    C.variables.forEach(k=>html.style.removeProperty(k));
    if(prefs.look!=='Existing') { const light=prefs.look==='Light'||(prefs.look==='System' && root.matchMedia && root.matchMedia('(prefers-color-scheme: light)').matches); Object.entries({...C.palette(prefs.accent,light),...prefs.advanced}).forEach(([k,v])=>html.style.setProperty(k,v)); }
    html.classList.toggle('ws-glass',prefs.glass);
    if(root.GraipLiquid)root.GraipLiquid.apply(!!prefs.liquid);
    html.style.setProperty('--ws-font',prefs.font ? '"'+prefs.font+'", sans-serif' : 'sfc, sans-serif');
    // m4-6: mirror colors.js font rule so clearing the font in the shell
    // does not leave the old font applied on sub-pages.
    let wsFontStyle = $('#ws-page-font');
    if (!wsFontStyle) { wsFontStyle = el('style',null,{id:'ws-page-font'}); d.head.append(wsFontStyle); }
    wsFontStyle.textContent = prefs.font ? 'body,button,input,select,textarea,p,h1,h2,h3,a,span {font-family:"'+prefs.font+'",sans-serif}' : '';
    html.classList.toggle('ws-custom-font',!!prefs.font);
    let font=$('#ws-google-font');
    const bundled=['onest','inter','geist','lexend','figree','jakarta','google sans','gg sans','funnel sans','quicksand','rubik','manrope','sora','space grotesk','interotf','sfc'];
    if(prefs.font && !bundled.includes(prefs.font.toLowerCase())) { if(!font){font=el('link',null,{id:'ws-google-font',rel:'stylesheet'});d.head.append(font);} font.href='https://fonts.googleapis.com/css2?family='+encodeURIComponent(prefs.font)+'&display=swap'; } else if(font) font.remove();
    let bg=$('#ws-background'); if(!bg){bg=el('div',null,{id:'ws-background','aria-hidden':'true'});d.body.prepend(bg);}
    bg.classList.toggle('ws-background-home',!prefs.glass);
    bg.style.background=prefs.background==='Color'?prefs.backgroundColor:'transparent';
    const token=++backgroundToken;
    if(objectUrl) {root.URL.revokeObjectURL(objectUrl);objectUrl=null;}
    if(prefs.background==='Image') imageStore('get').then(blob=>{if(token!==backgroundToken||!blob)return;objectUrl=root.URL.createObjectURL(blob);bg.style.backgroundImage='url("'+objectUrl+'")';}).catch(()=>status('Background image storage is unavailable.'));
    renderSnow(); renderPill(); applyMasking();
  }
  function renderSnow() {
    let snow=$('#ws-snow'); if(snow)snow.remove();
    const reduced=(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches) || d.documentElement.classList.contains('graip-reduced-motion');
    const control=$('#ws-snow-control'); if(control)control.disabled=!!reduced;
    const note=$('#ws-snow-note'); if(note)note.hidden=!reduced;
    if(!prefs.snow||reduced)return;
    snow=el('div',null,{id:'ws-snow','aria-hidden':'true'});
    for(let i=0;i<prefs.density;i++){const flake=el('i','•');flake.style.cssText='left:'+Math.random()*100+'%;animation-delay:-'+Math.random()*20+'s;animation-duration:'+(8+Math.random()*15)+'s';snow.append(flake);} d.body.append(snow);
  }
  function currentLook(){const look=Object.fromEntries(C.lookKeys.map(k=>[k,prefs[k]]));try{const theme=root.localStorage.getItem('graip_theme')||'midnight';if(C.valid('theme',theme))look.theme=theme;}catch(_){}return look;}
  function renderSettings() {
    const sidebar=$('.settings-sidebar'), content=$('.settings-content-container'); if(!sidebar||!content)return;
    const tab=el('button',null,{class:'settings-section','data-target':'workspace'});tab.append(el('i',null,{class:'far fa-sliders-h','aria-hidden':'true'}),' Workspace');tab.onclick=()=>openSettings('workspace');sidebar.append(tab);
    // Existing settings uses a static NodeList. This section is registered before the
    // new click handler and selected explicitly for compatibility with that code.
    const oldSwitch=root.switchSettingsPage;
    root.switchSettingsPage=function(target){if(target==='workspace'){ $$('.settings-page').forEach(n=>n.classList.remove('settings-active')); $('#settings-workspace').classList.add('settings-active'); $$('.settings-section').forEach(n=>n.style.background=n.dataset.target==='workspace'?'var(--bg-3)':'');} else { $('#settings-workspace').classList.remove('settings-active');tab.style.background='';if(oldSwitch)oldSwitch(target);} };
    const panel=el('div',null,{id:'settings-workspace',class:'settings-page ws-settings'}); content.append(panel);
    const live=el('p','',{id:'ws-status',role:'status'});panel.append(live);
    function group(title){const n=el('section',null,{class:'ws-setting-group'});n.append(el('h2',title));panel.append(n);return n;}
    let g=group('Shell and navigation');
    setting(g,'sleep','Sleep inactive tabs',['Off','Auto','On']);g.append(el('p','Background frames unload after 10 minutes. Auto enables this only on devices reporting 4 GB memory or less. Unsaved page state may be lost.'));
    const order=el('div',null,{id:'ws-order'});g.append(order); renderOrder();
    g=group('Custom appearance');setting(g,'look','Palette mode',['Existing','Dark','Light','System']);setting(g,'accent','Accent color');
    const advanced=el('details');advanced.append(el('summary','Advanced CSS variables'));g.append(advanced);
    C.variables.forEach(k=>{const n=input('color',prefs.advanced[k]||C.palette(prefs.accent,prefs.look==='Light')[k]);field(advanced,k,n);n.onchange=()=>{save('advanced',{...prefs.advanced,[k]:n.value});applyAppearance();};});
    button('Clear variable overrides',()=>{save('advanced',{});applyAppearance();},advanced);
    setting(g,'glass','Glass panels');const liquid=setting(g,'liquid','Liquid Glass (Chrome only)');const liquidRow=liquid.closest('.ws-field');const liquidNote=el('p','',{id:'ws-liquid-note',class:'ws-note'});liquid.setAttribute('aria-describedby','ws-liquid-note');if(liquidRow&&liquidRow.parentNode)liquidRow.parentNode.insertBefore(liquidNote,liquidRow.nextSibling);else g.append(liquidNote);const showLiquidNote=()=>{const why=root.GraipLiquid?root.GraipLiquid.reason():'';liquidNote.textContent=why;liquidNote.hidden=!why;};showLiquidNote();if(!(root.GraipLiquid&&root.GraipLiquid.supported())){liquid.disabled=true;}liquid.addEventListener('change',showLiquidNote);liquidTuning(g,liquid);setting(g,'background','Home / new-tab background',['None','Color','Image']);setting(g,'backgroundColor','Background color');
    const image=input('file','');image.accept='image/png,image/jpeg,image/webp,image/gif';field(g,'Background image (device only, max 8 MB)',image);
    image.onchange=async()=>{const file=image.files[0];if(!file)return;if(file.size>8*1024*1024||!/^image\/(png|jpeg|webp|gif)$/.test(file.type)){status('Choose a PNG, JPEG, WebP or GIF under 8 MB.');return;}try{await imageStore('put',file);save('background','Image');applyAppearance();status('Image saved only on this device.');}catch(_){status('Image storage is unavailable on this device.');}};
    button('Delete stored image',async()=>{try{await imageStore('delete');save('background','None');applyAppearance();status('Stored image deleted.');}catch(_){status('The stored image could not be deleted.');}},g);
    g.append(el('p','Images never enter backups or share codes. Imported Image mode needs an image already stored on this device.'));
    const snow=setting(g,'snow','Falling snow');snow.id='ws-snow-control';g.append(el('p','Snow is disabled by your system or graip reduced-motion preference.',{id:'ws-snow-note'}));setting(g,'density','Snow density');
    setting(g,'font','Google Fonts family name');
    const fonts=el('div',null,{class:'ws-fonts'});g.append(fonts);['sfc','onest','inter','geist','lexend','figree','jakarta','google sans','gg sans','funnel sans','quicksand','rubik','manrope','sora','space grotesk','interotf'].forEach(f=>button(f,()=>{if(save('font',f)){L(f?'font set':'font clear',{font:f});applyAppearance();fonts.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.textContent===f)));}},fonts).setAttribute('aria-pressed',String((prefs.font||'sfc')===f)));
    g.append(el('p','Reduced Motion remains in General. Existing themes, colors and bundled fonts are unchanged. Select Existing palette mode to return to the theme selector.'));
    g=group('Appearance presets');
    button('Save current look',()=>{const box=dialog('Save current look');const name=field(box,'Preset name',input('text','My look'));button('Save',()=>{if(!name.value.trim())return;if(update('presets',l=>[...l,{name:name.value.trim().slice(0,60),look:currentLook()}].slice(-12))){L('preset save');box.close();renderPresets();}},box);},g);
    const presets=el('div',null,{id:'ws-presets','data-log-private':'true'});g.append(presets);renderPresets();
    button('Copy share code',async()=>{try{await root.navigator.clipboard.writeText(C.encode(currentLook()));status('Appearance code copied.');L('appearance export');}catch(_){const box=dialog('Appearance share code');const code=el('textarea',C.encode(currentLook()),{'aria-label':'Share code'});box.append(code);code.select();L('appearance export');}},g);
    button('Import code',()=>{const box=dialog('Import appearance code');const code=field(box,'Appearance code',el('textarea'));const message=el('p','',{role:'status'});box.append(message);button('Import',()=>{try{const look=C.decode(code.value);Object.entries(look).forEach(([k,v])=>save(k,v));applyAppearance();L('appearance import');box.close();}catch(_){message.textContent='Invalid appearance code. No settings changed.';L('appearance import failed');}},box);},g);
    g=group('Home and new tab');[['shortcuts','Show shortcuts'],['clock','Show clock'],['todo','Show to-do list'],['notes','Show notes'],['pill','Top-center clock pill']].forEach(([k,l])=>setting(g,k,l));g.append(el('p','Drag widgets by their headers; resize from their lower-right corners. Focus a widget and use arrows to move; Shift+arrows resizes it.'));
    g=group('Search and disguise');const template=setting(g,'searchTemplate','Custom search URL template (%s)');const preview=el('p','',{id:'ws-search-preview'});g.append(preview); const updatePreview=()=>{let engine='Google';try{engine=root.localStorage.getItem('graip_searchEngine')||'Google';}catch(_){/* storage blocked: preview still works */}preview.textContent='Preview: '+C.search('hello world',engine,template.value);};template.addEventListener('input',updatePreview);d.addEventListener('searchEngineUpdated',updatePreview);updatePreview();
    button('Use Custom tab disguise',()=>{try{root.localStorage.setItem('graip_cloakProfile','Custom');root.localStorage.setItem('decoy','Custom');root.GraipCloak && root.GraipCloak.applyCloak('Custom');status('Custom disguise selected.');}catch(_){status('Storage unavailable.');}},g);
    const title=setting(g,'disguiseTitle','Custom tab title'), icon=setting(g,'disguiseIcon','Custom favicon URL (http/https or base64 raster image)');[title,icon].forEach(n=>n.addEventListener('change',()=>root.GraipCloak && root.GraipCloak.applyCloak()));
    setting(g,'hideAway','Hide when you switch away');setting(g,'masking','UI character masking (0–3)');g.append(el('p','Masking is cosmetic, not a privacy or filtering guarantee. Editable text, URLs, games and page content are never rewritten. Auto cover uses Auto about:blank in Cloaking; it runs on your first click and uses the panic destination.'));
    g=group('Shortcuts'); const shortcuts=[['Ctrl+K','Command palette'],['Ctrl+L','Focus address bar'],['Ctrl+1…8 / Ctrl+9','Switch to tab N / last tab'],['Ctrl+T / Ctrl+W','New tab / close tab (outside text fields)'],['Ctrl+Shift+T','Reopen last closed tab (outside text fields)'],['Alt+Left / Alt+Right','Back / forward (outside text fields)'],['/','Focus home or Games search (outside fields)'],['Ctrl+.','Toggle clock launcher dock'],['Esc','Close dialogs / return from panic decoy'],['Configured panic key','See Cloaking → Panic Key'],['Arrow keys / Shift+arrows','Move / resize focused widget']];const dl=el('dl');shortcuts.forEach(([k,v])=>dl.append(el('dt',k),el('dd',v)));g.append(dl);
    g=group('Welcome tour');button('Replay tour',()=>tour(),g);
    $$('.settings-page:not(#settings-workspace)').forEach(page=>{
      let item;
      [...page.children].forEach(node=>{
        if(node.tagName==='H2'){item=el('section',null,{class:'ws-search-item'});page.insertBefore(item,node);}
        if(item)item.append(node);
      });
    });
    const search=input('search','');search.placeholder='Search settings';search.setAttribute('aria-label','Search settings');sidebar.prepend(search);
    search.oninput=()=>{const q=search.value.toLowerCase().trim(); $$('.settings-page').forEach(page=>{if(q){page.classList.add('ws-searching');page.hidden=!page.textContent.toLowerCase().includes(q);page.querySelectorAll('.ws-setting-group,.ws-search-item').forEach(item=>item.hidden=!item.textContent.toLowerCase().includes(q));page.querySelectorAll('.ws-field').forEach(item=>item.hidden=!item.textContent.toLowerCase().includes(q));}else{page.classList.remove('ws-searching');page.hidden=false;page.querySelectorAll('.ws-setting-group,.ws-search-item,.ws-field').forEach(item=>item.hidden=false);}}); $$('.settings-section').forEach(n=>{const p=$('#settings-'+n.dataset.target);n.hidden=!!q&&p&&!p.textContent.toLowerCase().includes(q);});};
    function renderPresets(){presets.replaceChildren();prefs.presets.forEach((p)=>{const row=el('div',null,{class:'ws-row'});const applyBtn=button('Apply '+p.name,()=>{Object.entries(p.look).forEach(([k,v])=>save(k,v));applyAppearance();L('preset apply');},row);applyBtn.setAttribute('data-log-label','apply preset');const delP=button('Delete '+p.name,()=>{if(update('presets',l=>l.filter(x=>x.name!==p.name))){L('preset delete');renderPresets();}},row);delP.setAttribute('data-log-label','delete preset');presets.append(row);});}
  }
  let navEntries=[];
  function applySidebar(){const nav=$('body > nav');if(!nav)return;nav.classList.add('ws-sidebar');nav.classList.remove('ws-rail');const ul=nav.querySelector('ul');const indices=[...prefs.order.filter(i=>i<navEntries.length),...navEntries.map((_,i)=>i).filter(i=>!prefs.order.includes(i))];indices.forEach(i=>{if(navEntries[i])ul.append(navEntries[i]);});const toggle=$('#ws-collapse');if(toggle){toggle.textContent=prefs.collapsed?'»':'«';toggle.setAttribute('aria-expanded',String(!prefs.collapsed));if(toggle.dataset.collapseLogged!==String(prefs.collapsed)){toggle.dataset.collapseLogged=String(prefs.collapsed);L('sidebar collapse',{collapsed:prefs.collapsed});}}}
  // O1-05: transform and opacity only. Labels slide in on expand; icons settle on collapse.
  // Reduced Motion (app toggle or OS) skips it. Nothing is left set after it finishes.
  function animateSidebar(wasCollapsed){
    const nav=$('body > nav');if(!nav||!nav.animate)return;
    if(root.document.documentElement.classList.contains('reduce-motion')||(root.matchMedia&&root.matchMedia('(prefers-reduced-motion: reduce)').matches))return;
    if(wasCollapsed){nav.querySelectorAll('.ws-nav-label').forEach(l=>l.animate([{opacity:0,transform:'translateX(-6px)'},{opacity:1,transform:'none'}],{duration:240,easing:'cubic-bezier(0.2,0,0,1)'}));}
    else{nav.querySelectorAll('a > i').forEach(i=>i.animate([{opacity:.6,transform:'translateX(-4px)'},{opacity:1,transform:'none'}],{duration:160,easing:'cubic-bezier(0.2,0,0,1)'}));}
  }
  function setupSidebar(){const nav=$('body > nav');if(!nav)return;navEntries=[...nav.querySelectorAll('li')].filter(n=>n.querySelector('a'));navEntries.forEach(li=>{const a=li.querySelector('a');const label=a.getAttribute('aria-label')||a.title||a.dataset.page||'';a.title=label;a.setAttribute('aria-label',label);a.append(el('span',label,{class:'ws-nav-label'}));});nav.querySelectorAll('.divider').forEach(n=>n.remove());const b=button('«',()=>{const was=prefs.collapsed;save('collapsed',!prefs.collapsed);applySidebar();animateSidebar(was);});b.id='ws-collapse';b.title='Toggle sidebar';b.setAttribute('aria-label','Toggle sidebar');nav.prepend(b);applySidebar();}
  function renderOrder(){const list=$('#ws-order');if(!list)return;list.replaceChildren(el('h3','Sidebar order'));const order=[...prefs.order.filter(i=>i<navEntries.length),...navEntries.map((_,i)=>i).filter(i=>!prefs.order.includes(i))];order.filter(id=>navEntries[id]).forEach((id,i)=>{const row=el('div',null,{class:'ws-row'});row.append(el('span',navEntries[id].textContent));[-1,1].forEach(delta=>{const b=button(delta<0?'Move up':'Move down',()=>{const next=[...order];[next[i],next[i+delta]]=[next[i+delta],next[i]];if(update('order',()=>next)){L('order change',{i});applySidebar();renderOrder();}},row);b.setAttribute('aria-label',(delta<0?'Move up ':'Move down ')+navEntries[id].textContent);b.disabled=i+delta<0||i+delta>=order.length;});list.append(row);});const reset=button('Reset order',()=>{if(update('order',()=>[])){L('order change',{reset:true});applySidebar();renderOrder();}},list);reset.disabled=!prefs.order.length;list.append(el('p','Move controls are disabled at the ends. Reset is available after changing the order.'));}
  function rememberGame(g){
    if (/^\/pages\/[a-z-]+\.html$/.test(g.url || '')) return;
    const url='/pages/play.html?launch='+encodeURIComponent(g.url)+'&graipOverlay=1';
    update('recents',l=>[{name:g.name,url},...l.filter(r=>r.url!==url)].slice(0,12));
    renderGames();
  }
  function play(g){
    rememberGame(g);
    // m4-9: pinned first-party games (minesweeper, daily-word) open directly
    // instead of through the play.html overlay wrapper.
    if (/^\/pages\/[a-z-]+\.html$/.test(g.url || '')) { openPage(g.url.replace(/^\/pages\//, '').replace(/\.html$/, '')); return; }
    openPage('play.html?launch='+encodeURIComponent(g.url)+'&graipOverlay=1');
  }
  function renderGames(){const row=$('#ws-games');if(!row)return;const standalone=host()===root;const recent=prefs.recents.slice(0,4);const suggested=((host().graipGames||[]).length?host().graipGames:(root.graipGames||[])).filter(g=>g&&g.name&&g.url).map(g=>({g,n:Math.random()})).sort((a,b)=>a.n-b.n).slice(0,4).map(x=>x.g);const useRecent=recent.length>0;const games=useRecent?recent:suggested;row.replaceChildren();if(games.length){row.append(el('h3','Keep playing'));games.forEach(g=>{ const direct=/^\/pages\/[a-z-]+\.html$/.test(g.url||''); button(g.name,()=>useRecent&&!direct?openPage(g.url.replace('/pages/','')):play(g),row); });}if(!standalone)button('All games',()=>openPage('games'),row);}
  function renderHome(){const home=$('#homeContent');if(!home)return;
    // Keep the original hero centered in its own viewport-height flow region.
    // Workspace widgets follow it rather than changing the hero's anchor.
    let hero=$('#ws-hero');
    if(!hero){hero=el('div',null,{id:'ws-hero'});[...home.childNodes].filter(n=>n.id!=='ws-home').forEach(n=>hero.append(n));home.prepend(hero);}
let area=$('#ws-home');if(!area){area=el('div',null,{id:'ws-home'});home.append(area);}area.replaceChildren();const tilesBar=el('div',null,{class:'ws-tiles-bar'});button('Edit',tilesEditor,tilesBar);area.append(tilesBar);area.onpointerup=()=>alignTilesBar();area.onkeyup=()=>alignTilesBar();const shortcuts=el('div',null,{class:'ws-home-shortcuts'});if(prefs.shortcuts){button('Bookmarks',bookmarks,shortcuts);if(host()!==root){button('Games',()=>openPage('games'),shortcuts);button('Apps',()=>openPage('apps'),shortcuts);}area.append(shortcuts);}const widgets=el('div',null,{class:'ws-widgets'});area.append(widgets);
    ['clock','todo','notes','calc','timer','calendar'].forEach(key=>{if(!prefs[key])return;const widget=el('section',null,{class:'ws-widget',tabindex:'0','aria-label':key+' widget. Arrow keys move; Shift arrows resize.','data-log-private':'true','data-tile':key});const header=el('h3',({todo:'To-do list',calc:'Calculator',timer:'Timer',calendar:'Calendar'})[key]||key[0].toUpperCase()+key.slice(1));widget.append(header);const state=prefs.widgets[key]||{};widget.style.width=(state.w||240)+'px';widget.style.height=(state.h||({calc:360,calendar:300,timer:280}[key]||190))+'px';widget.style.transform='translate('+(state.x||0)+'px,'+(state.y||0)+'px)';
      const persist=(e)=>{if(e && e.target && e.target.closest('h3, input, textarea, button'))return;const old=prefs.widgets[key]||{};save('widgets',{...prefs.widgets,[key]:{...old,w:Math.min(2000,widget.offsetWidth),h:Math.min(2000,widget.offsetHeight)}});};
      let drag;header.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();const old=prefs.widgets[key]||{};drag={x:e.clientX,y:e.clientY,ox:old.x||0,oy:old.y||0};header.setPointerCapture(e.pointerId);};header.onpointermove=e=>{if(!drag)return;const x=Math.max(0,Math.min(1500,drag.ox+e.clientX-drag.x)),y=Math.max(0,Math.min(1500,drag.oy+e.clientY-drag.y));widget.style.transform='translate('+x+'px,'+y+'px)';widget.dataset.x=x;widget.dataset.y=y;};header.onpointerup=()=>{if(!drag)return;const original=drag;drag=null;const moved=widget.dataset.x!==undefined||widget.dataset.y!==undefined;if(moved)L('widget move',{key});save('widgets',{...prefs.widgets,[key]:{...(prefs.widgets[key]||{}),x:widget.dataset.x===undefined?original.ox:Number(widget.dataset.x),y:widget.dataset.y===undefined?original.oy:Number(widget.dataset.y),w:Math.min(2000,widget.offsetWidth),h:Math.min(2000,widget.offsetHeight)}});};
      widget.onkeydown=e=>{if(e.target!==widget||!e.key.startsWith('Arrow'))return;e.preventDefault();L(e.shiftKey?'widget resize':'widget move',{key});const old=prefs.widgets[key]||{},n={x:old.x||0,y:old.y||0,w:widget.offsetWidth,h:widget.offsetHeight};const prop=e.shiftKey?(e.key==='ArrowLeft'||e.key==='ArrowRight'?'w':'h'):(e.key==='ArrowLeft'||e.key==='ArrowRight'?'x':'y');n[prop]=Math.max(e.shiftKey?150:0,Math.min(1500,n[prop]+(['ArrowLeft','ArrowUp'].includes(e.key)?-10:10)));save('widgets',{...prefs.widgets,[key]:n});widget.style.width=n.w+'px';widget.style.height=n.h+'px';widget.style.transform='translate('+n.x+'px,'+n.y+'px)';};widget.addEventListener('pointerup',persist);
      if(key==='clock'){widget.append(el('time','',{class:'ws-clock'}));}
      if(key==='calc'){widget.append(calculator());}
      if(key==='timer'){widget.append(timerTile());}
      if(key==='calendar'){widget.append(calendarTile());}
      if(key==='notes'){const note=el('textarea',prefs.note,{'aria-label':'Notes','maxlength':'8000',placeholder:'A little space to think…','data-log-private':'true'});let noteTimer=null;
      note.oninput=()=>{clearTimeout(noteTimer);noteTimer=setTimeout(()=>{L('note edited');},2000);save('note',note.value);};widget.append(note);}
      if(key==='todo'){const form=el('form',null,{'data-log-private':'true'});const add=input('text','');add.placeholder='Add a task';add.setAttribute('aria-label','New task');form.append(add);const b=el('button',null,{type:'submit','aria-label':'Add task','data-log-label':'add task',class:'ws-add-plus'});b.append(el('i',null,{class:'fas fa-plus','aria-hidden':'true'}));form.append(b);form.onsubmit=e=>{e.preventDefault();if(add.value.trim()&&update('todos',l=>[...l,{text:add.value.trim(),done:false}])){L('task add');renderHome();}};widget.append(form);prefs.todos.forEach((t,rowIndex)=>{const text=t.text;const occurrence=prefs.todos.slice(0,rowIndex).filter(v=>v.text===text).length;const row=el('div',null,{class:'ws-row'}),check=input('checkbox','');check.checked=!!t.done;const span=el('span',text);span.id='ws-todo-'+Math.random().toString(36).slice(2,8);check.setAttribute('aria-labelledby',span.id);check.onchange=()=>{L('task toggle');update('todos',l=>{let seen=0;return l.map(v=>{if(v.text!==text)return v;const hit=seen===occurrence;seen++;return hit?{...v,done:check.checked}:v;});});};row.append(check,span);const del=button('Delete',()=>{L('task delete');update('todos',l=>{let seen=0;return l.filter(v=>{if(v.text!==text)return true;const hit=seen===occurrence;seen++;return !hit;});});renderHome();},row);del.setAttribute('data-log-label','delete task');widget.append(row);});}widgets.append(widget);
    });const games=el('div',null,{id:'ws-games'});area.append(games);renderGames();tick();mountTiles(area,shortcuts,games);alignTilesBar();if(root.GraipLiquid)root.GraipLiquid.refresh();}
  // O1-31: the Edit bar ends where the widget row ends, so it sits on the grid's right edge.
  function alignTilesBar(){
    const area=$('#ws-home'), bar=area&&area.querySelector('.ws-tiles-bar');
    if(!bar) return;
    const widgets=[...area.querySelectorAll('.ws-widget')].filter(w=>w.getBoundingClientRect().width>0);
    if(!widgets.length){ bar.style.removeProperty('--ws-row-w'); return; }
    const left=area.getBoundingClientRect().left;
    const right=Math.max(...widgets.map(w=>w.getBoundingClientRect().right));
    bar.style.setProperty('--ws-row-w', Math.max(0,Math.round(right-left))+'px');
  }
  // O1-09: a calculator tile. Left to right, no eval, no network. Entries are never logged.
  function calculator(){
    const wrap=el('div',null,{class:'ws-calc','data-log-private':'true'});
    const shown=el('output','0',{class:'ws-calc-out','aria-live':'polite','aria-label':'Calculator result'});
    const keys=el('div',null,{class:'ws-calc-keys'});
    let acc=null, op=null, entry='0', fresh=true;
    const show=()=>{shown.textContent=entry;};
    const reset=()=>{ if(entry==='Error'){acc=null;op=null;entry='0';fresh=true;} };
    const apply=(a,o,b)=>o==='+'?a+b:o==='−'?a-b:o==='×'?a*b:(b===0?NaN:a/b);
    const digit=(d)=>{ reset(); if(d==='.'){ if(fresh){entry='0.';fresh=false;} else if(!entry.includes('.')) entry+='.'; } else if(fresh){entry=d;fresh=false;} else entry=entry==='0'?d:entry+d; show(); };
    const operator=(o)=>{ reset(); const v=Number(entry); acc=(acc!==null&&op&&!fresh)?apply(acc,op,v):v; op=o; fresh=true; entry=String(acc); if(!Number.isFinite(acc)){entry='Error';acc=null;op=null;} show(); };
    const equals=()=>{ reset(); if(op===null) return; const r=apply(acc,op,Number(entry)); acc=null; op=null; fresh=true; entry=Number.isFinite(r)?String(r):'Error'; show(); };
    const clear=()=>{acc=null;op=null;entry='0';fresh=true;show();};
    // CR-03: each key is announced by what it shows (7, plus, equals); the log keeps the neutral label.
    const add=(text,label,fn,cls,name)=>{const b=el('button',text,{type:'button',class:cls||'','aria-label':name||label,'data-log-label':label});b.onclick=fn;keys.append(b);};
    const names={'÷':'divide','×':'times','−':'minus','+':'plus','.':'decimal point','C':'clear','=':'equals'};
    [['7','8','9','÷'],['4','5','6','×'],['1','2','3','−'],['0','.','C','+']].forEach(row=>row.forEach(t=>{
      if(t==='C') add(t,'calc clear',clear,'',names[t]);
      else if('÷×−+'.includes(t)) add(t,'calc operator',()=>operator(t),'',names[t]);
      else add(t,t==='.'?'calc decimal':'calc digit',()=>digit(t),'',names[t]||t);
    }));
    add('=','calc equals',equals,'ws-calc-wide',names['=']);
    wrap.append(shown,keys);
    return wrap;
  }
  // O1-09: a stopwatch and a countdown. Runs on the device only. Logs record the action and mode, never a time.
  // CR-06: renderHome() rebuilds the tiles. The timer state lives here, so a rebuild resumes the same clock.
  let timerMemo={mode:'stopwatch',running:false,touched:false,base:0,startedAt:0,total:300000,minutes:'5'};
  function timerTile(){
    const wrap=el('div',null,{class:'ws-timer','data-log-private':'true'});
    const modes=el('div',null,{class:'ws-timer-modes',role:'group','aria-label':'Timer mode'});
    const shown=el('output','00:00',{class:'ws-timer-out','aria-label':'Time'});
    const minutes=input('number',timerMemo.minutes); minutes.min='1'; minutes.max='180'; minutes.setAttribute('aria-label','Countdown minutes');
    const status=el('p',null,{class:'ws-timer-status',role:'status'});
    const actions=el('div',null,{class:'ws-timer-actions'});
    let mode=timerMemo.mode, running=timerMemo.running, touched=timerMemo.touched, base=timerMemo.base, startedAt=timerMemo.startedAt, total=timerMemo.total, handle=null;
    const clampMinutes=()=>Math.min(180,Math.max(1,Math.floor(Number(minutes.value)||5)));
    const fmt=(ms)=>{const s=Math.max(0,Math.floor(ms/1000));const h=Math.floor(s/3600),m=Math.floor(s%3600/60),sec=s%60;const p=n=>String(n).padStart(2,'0');return h?h+':'+p(m)+':'+p(sec):p(m)+':'+p(sec);};
    const elapsed=()=>running?base+(Date.now()-startedAt):base;
    const current=()=>mode==='stopwatch'?elapsed():Math.max(0,total-elapsed());
    const stopClock=()=>{ if(handle!==null){ clearInterval(handle); handle=null; } };
    const paint=()=>{
      if(mode==='countdown'&&!running&&!touched) total=clampMinutes()*60000;
      shown.textContent=fmt(current());
      main.textContent=running?'Pause':(touched?'Resume':'Start');
      minutes.disabled=mode!=='countdown'||running||touched;
      note.hidden=!(mode==='countdown'&&minutes.disabled);
      modeButtons.forEach(([b,m])=>b.setAttribute('aria-pressed',String(m===mode)));
      timerMemo={mode,running,touched,base,startedAt,total,minutes:minutes.value};
    };
    const tickClock=()=>{
      if(wrap.isConnected===false){ stopClock(); return; }
      if(mode==='countdown'&&running&&elapsed()>=total){ base=total; running=false; stopClock(); status.textContent="Time's up"; }
      paint();
    };
    const start=()=>{
      if(mode==='countdown'&&base>=total){ base=0; }
      if(mode==='countdown'&&!touched) total=clampMinutes()*60000;
      status.textContent='';
      running=true; touched=true; startedAt=Date.now(); stopClock(); handle=setInterval(tickClock,250);
      L('timer start',{mode}); paint();
    };
    const pause=()=>{ base=elapsed(); running=false; stopClock(); L('timer pause',{mode}); paint(); };
    const reset=()=>{ running=false; touched=false; base=0; stopClock(); status.textContent=''; L('timer reset',{mode}); paint(); };
    const setMode=(next)=>{ if(next===mode) return; running=false; touched=false; base=0; stopClock(); status.textContent=''; mode=next; L('timer mode',{mode}); paint(); };
    const modeButtons=[['Stopwatch','stopwatch'],['Countdown','countdown']].map(([label,m])=>{
      const b=button(label,()=>setMode(m),modes); b.setAttribute('aria-pressed',String(m===mode)); return [b,m];
    });
    const main=button('Start',()=>{ if(running) pause(); else start(); },actions);
    button('Reset',reset,actions);
    minutes.onchange=()=>paint();
    const note=el('p',"Stop the timer to change the minutes.",{class:'ws-timer-note'});
    const minRow=el('label',null,{class:'ws-timer-min'}); minRow.append(el('span','Minutes'),minutes);
    wrap.append(modes,shown,minRow,note,actions,status);
    if(running) handle=setInterval(tickClock,250);  // resume a clock that was running before the rebuild
    paint();
    return wrap;
  }
  // O1-09: a month calendar. Local dates only; the shown dates are never logged.
  function calendarTile(){
    const wrap=el('div',null,{class:'ws-cal','data-log-private':'true'});
    const now=new Date(); let y=now.getFullYear(), m=now.getMonth();
    const head=el('div',null,{class:'ws-cal-head'});
    const grid=el('div',null,{class:'ws-cal-grid','aria-label':'Days of the month'});
    const paint=()=>{
      title.textContent=new Date(y,m,1).toLocaleDateString([],{month:'short',year:'numeric'});
      grid.replaceChildren();
      for(let i=0;i<7;i++){ const d=new Date(2026,0,4+i); grid.append(el('span',d.toLocaleDateString([],{weekday:'narrow'}),{class:'ws-cal-dow','aria-label':d.toLocaleDateString([],{weekday:'long'})})); }
      const first=new Date(y,m,1).getDay(), days=new Date(y,m+1,0).getDate(), t=new Date();
      for(let i=0;i<first;i++) grid.append(el('span','',{class:'ws-cal-blank','aria-hidden':'true'}));
      for(let d=1;d<=days;d++){
        const isToday=y===t.getFullYear()&&m===t.getMonth()&&d===t.getDate();
        const cell=el('span',String(d),{class:'ws-cal-day'+(isToday?' ws-cal-today':'')});
        if(isToday) cell.setAttribute('aria-current','date');
        grid.append(cell);
      }
    };
    const go=(step)=>{ if(step===0){ const n=new Date(); y=n.getFullYear(); m=n.getMonth(); } else { const d=new Date(y,m+step,1); y=d.getFullYear(); m=d.getMonth(); } L('calendar month',{step}); paint(); };
    const prev=button('‹',()=>go(-1),head); prev.setAttribute('aria-label','Previous month');
    const title=el('strong','',{class:'ws-cal-title','aria-live':'polite'}); head.append(title);
    const next=button('›',()=>go(1),head); next.setAttribute('aria-label','Next month');
    button('Today',()=>go(0),head);
    wrap.append(head,grid);
    paint();
    return wrap;
  }
  // O1-09: the Edit panel shows and hides the Home tiles. It writes the same validated prefs as Settings.
  function tilesEditor(){
    const box=dialog('Home tiles');
    const list=el('div',null,{class:'ws-tile-editor'});
    const keys=[['shortcuts','Bookmarks'],['clock','Clock'],['todo','To-do'],['notes','Notes'],['calc','Calculator'],['timer','Timer'],['calendar','Calendar'],['pill','Top-center clock pill']];
    const boxes={};
    const setOne=(k,on)=>{boxes[k].checked=on;boxes[k].setAttribute('aria-checked',on?'true':'false');save(k,on);};
    keys.forEach(([k,label])=>{const cb=switchField(list,label,'ws-tile-'+k,!!prefs[k],(on)=>{save(k,on);renderHome();renderPill();L('tile toggle',{key:k,on});});boxes[k]=cb;});
    box.append(list);
    const row=el('div',null,{class:'ws-tile-editor-actions'});
    button('Show all',()=>{keys.forEach(([k])=>setOne(k,true));renderHome();renderPill();L('tiles show all');},row);
    button('Hide all',()=>{keys.forEach(([k])=>setOne(k,false));renderHome();renderPill();L('tiles hide all');},row);
    box.append(row);
    // CR-05: the Edit button is not rebuilt on open. On close, focus the Edit button that is on the page now.
    box.addEventListener('close',()=>{const edit=[...d.querySelectorAll('.ws-tiles-bar button')].find(b=>b.textContent==='Edit');if(edit)edit.focus();});
  }
  // O1-29/36: on phones the widgets become a tile grid; each tile opens its widget in one sheet.
  function mountTiles(area,shortcuts,games){
    if(!root.GraipTileSheet)return;
    const items=[];
    [['clock','Clock','ri-time-line'],['todo','To-do','ri-checkbox-circle-line'],['notes','Notes','ri-sticky-note-line'],['calc','Calculator','ri-calculator-line'],['timer','Timer','ri-timer-line'],['calendar','Calendar','ri-calendar-line']].forEach(([key,label,icon])=>{const node=area.querySelector('[data-tile="'+key+'"]');if(node)items.push({key,label,icon,node});});
    if(shortcuts&&shortcuts.childNodes.length)items.push({key:'bookmarks',label:'Bookmarks',icon:'ri-bookmark-line',node:shortcuts});
    if(games&&games.childNodes.length)items.push({key:'recent',label:'Keep playing',icon:'ri-gamepad-line',node:games});
    root.GraipTileSheet.render(area,items);
  }
  root.addEventListener&&root.addEventListener('resize',()=>{if($('#ws-home'))alignTilesBar();});
  let dockOpen=false;
  function renderPill(){let pill=$('#ws-pill');if(pill)pill.remove();if(!prefs.pill&&!dockOpen)return;pill=el('div',null,{id:'ws-pill'});button('',()=>{dockOpen=!dockOpen;renderPill();tick();},pill).classList.add('ws-clock');if(dockOpen){button('Apps',()=>openPage('apps'),pill).setAttribute('data-log-label','apps');button('Games',()=>openPage('games'),pill).setAttribute('data-log-label','games');prefs.bookmarks.slice(0,8).forEach(b=>{const bb=button(b.name,()=>browse(b.url),pill);bb.setAttribute('data-log-label','open bookmark');});}d.body.append(pill);tick();}
  function tick(){const now=new Date();$$('.ws-clock').forEach(n=>{n.textContent=now.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})+' · '+now.toLocaleDateString([],{weekday:'short',month:'short',day:'numeric'});});}
  function applyMasking(){// Only shell-owned static labels: never walk arbitrary pages or editable content.
    $$('.ws-nav-label, .ws-setting-group > h2').forEach(n=>{if(!n.dataset.wsOriginal)n.dataset.wsOriginal=n.textContent;n.textContent=C.mask(n.dataset.wsOriginal,prefs.masking);});}
  let cover;
  function uncover(){if(cover){cover.remove();cover=null;}}
  function coverAway(){if(!prefs.hideAway||cover||!shell())return;cover=el('div',null,{id:'ws-away','aria-label':'Disguise cover'});const chosen=root.GraipCloak && root.GraipCloak.profile(root.GraipCloak.profileName());const html=chosen && root.GraipCloak.decoyMarkup ? root.GraipCloak.decoyMarkup(chosen.page) : null;if(html){const frame=el('iframe',null,{title:'Disguise page',sandbox:''});frame.srcdoc=html;cover.append(frame);}else cover.append(el('h1',prefs.disguiseTitle),el('p','Your document is ready.'));d.body.append(cover);}
  function tour(){const box=dialog(welcome.title);const heading=box.querySelector('h2');heading&&heading.classList.add('ws-welcome-title');let step=0;L('tour start');const content=el('div'),dots=el('p',null,{'aria-label':'Tour progress'});box.append(content,dots);const skip=button('Skip',()=>{L('tour skip');finish();},box),next=button('Next',()=>{if(step===3)finish();else{step++;draw();}},box);box.addEventListener('cancel',()=>save('tourDone',true));box.addEventListener('close',()=>save('tourDone',true));function finish(){save('tourDone',true);L('tour done');box.close();}function draw(){L('tour step',{n:step+1});const steps=[['Browse your way','Search from Home or the address bar. Ctrl+K finds pages, games and settings.'],['Find a game','Open Games to explore the library. Your recently played games appear on Home.'],['Make it yours','Open Settings → Workspace for themes, fonts, widgets and navigation.'],['Know your panic key','Configure and test your panic key in Settings → Cloaking before relying on it.']];content.replaceChildren(el('h3',steps[step][0]),el('p',steps[step][1]));dots.textContent=[0,1,2,3].map(i=>i===step?'●':'○').join(' ');dots.setAttribute('aria-label','Step '+(step+1)+' of 4');next.textContent=step===3?'Finish':'Next';}draw();skip.focus();}
  function syncHomeVisibility(){
    const home=$('#homeContent');if(!home||!shell())return;
    const obscured=!!$('.settings-shown') || !!$('.browser-container[style*="pointer-events: all"]');
    if(home.classList.contains('ws-home-obscured')!==obscured)home.classList.toggle('ws-home-obscured',obscured);
    home.inert=obscured;
  }
  let catalogPromise;
  function loadSuggestions(){
    if(shell() || ((host().graipGames||[]).length?host().graipGames:(root.graipGames||[])).length){renderGames();return;}
    // A new tab may load before the parent catalog or without a shell at all.
    // Fetch only our selected first-party manifest; never a user-supplied URL.
    if(!catalogPromise){
      let store='classplay';try{if(root.localStorage.getItem('graip_gameStore')==='GN-Math')store='gn-math';}catch(_){}
      catalogPromise=root.fetch('/assets/json/'+store+'.json').then(r=>{if(!r.ok)throw Error('Catalog unavailable');return r.json();}).then(items=>{
        root.graipGames=Array.isArray(items)?items.filter(g=>g&&typeof g.name==='string'&&typeof g.url==='string'):[];
        renderGames();
      }).catch(()=>{const row=$('#ws-games');if(row)row.append(el('p','Game suggestions are temporarily unavailable.'));});
    }
    return catalogPromise;
  }
  function init(){if(!$('#homeContent'))return;if(root.matchMedia){const phone=root.matchMedia('(max-width: 699px)');if(phone.addEventListener)phone.addEventListener('change',()=>renderHome());}setupSidebar();renderSettings();renderHome();applyAppearance();loadSuggestions();const h=host();if(h!==root){try{h.document.addEventListener('graipGamesReady',renderGames);root.addEventListener('pagehide',()=>h.document.removeEventListener('graipGamesReady',renderGames),{once:true});}catch(_){}}if(shell()){const tools=$('.browser-buttons .hcontainer');if(tools){const star=iconButton('far fa-star',addBookmark,tools);star.title='Add bookmark';star.setAttribute('aria-label','Add bookmark');const split=iconButton('far fa-table-columns',()=>root.GraipTabs && root.GraipTabs.toggleSplit(),tools);split.title='Toggle split view';split.setAttribute('aria-label','Toggle split view');iconButton('far fa-command',palette,tools).setAttribute('aria-label','Command palette');}d.addEventListener('keydown',e=>{const typing=e.target && (e.target.closest('input,textarea,select,[contenteditable="true"]'));if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){if($('dialog.ws-dialog[open]'))return;e.preventDefault();palette('keyboard');}if((e.ctrlKey||e.metaKey)&&e.key==='.'){e.preventDefault();dockOpen=!dockOpen;renderPill();}if(e.key==='/'&&!typing&&!$('dialog[open]')&&!e.defaultPrevented){const n=$('.games-wrapper.settings-shown #games-search')||($('#homeContent').style.display!=='none'?$('#homesearch'):null);if(n){e.preventDefault();n.focus();}}});d.addEventListener('visibilitychange',()=>d.hidden?coverAway():uncover());d.addEventListener('graipGamesReady',renderGames);
      if(root.MutationObserver){
        const observer=new root.MutationObserver(syncHomeVisibility);
        // Only watch the containers whose class/style changes affect Home visibility.
        ['.settings-container','.games-wrapper','.apps-wrapper','.partners-wrapper','.browser-container'].forEach(sel=>{
          const n=$(sel);if(n)observer.observe(n,{subtree:true,attributes:true,attributeFilter:['class','style']});
        });
        syncHomeVisibility();
      }
d.addEventListener('themeUpdated',e=>{if(C.valid('theme',e.detail))save('theme',e.detail);});if(!prefs.tourDone)tour();}
    if(root.matchMedia){['(prefers-reduced-motion: reduce)','(prefers-color-scheme: light)'].forEach(q=>{const m=root.matchMedia(q);m.addEventListener && m.addEventListener('change',applyAppearance);});}const reduced=$('#reduce-motion-toggle');if(reduced)reduced.addEventListener('change',renderSnow);root.setInterval(tick,1000);
  }
  root.GraipWorkspace={openSettings,openPage,bookmarks,palette,rememberGame,get:()=>prefs};
  root.addEventListener('storage',e=>{if(e.key==='graip_workspace'){prefs=C.parse(e.newValue);applyAppearance();renderHome();applySidebar();}});
  if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',init,{once:true});else init();
})(typeof globalThis !== 'undefined' ? globalThis : this);
