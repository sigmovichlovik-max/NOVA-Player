
(function(){
  // ===== СПИСОК ИЗМЕНЕНИЙ =====
  // Каждая правка = новая версия: добавляй запись СВЕРХУ. Версия приложения берётся из первой записи.
  var CHANGELOG=window.LP_CHANGELOG||[{v:'?',d:'',items:['Не найден changelog.js']}];
  var VERSION=CHANGELOG[0].v;

  window.addEventListener('error',function(e){ var el=document.getElementById('err'); if(el) el.textContent='Ошибка: '+e.message+' (стр. '+e.lineno+')'; });
  window.addEventListener('unhandledrejection',function(e){ var el=document.getElementById('err'); if(el) el.textContent='Ошибка: '+((e.reason&&e.reason.message)||e.reason); });
  var EXT=/\.(mp3|flac|wav|ogg|oga|m4a|aac|opus|weba)$/i;
  var $=function(id){return document.getElementById(id);};
  var audio=$('audio'), listEl=$('list'), countEl=$('count'), titleEl=$('title'), errEl=$('err');
  var seek=$('seek'), curEl=$('cur'), durEl=$('dur'), playBtn=$('play'), shuffleBtn=$('shuffle'), repeatBtn=$('repeat');
  var tracks=[], curId=null, seeking=false, query='', favOnly=false;
  var hist=[], pendingSeek=0, userStarted=false, errN=0;

  // ===== НАСТРОЙКИ =====
  var S={auto:true,fs:16,vol:0.8,shuffle:false,repeat:false,theme:'auto',speed:1,eq:[0,0,0],last:null,seen:null,listen:0,
    accent:'#1db954',radius:10,pad:10,sort:'name',num:true,btns:true,showVol:true,skb:false,skip:10,clean:false,
    vizStyle:'bars',vizColor:'accent',vizColor2:'#ff4fa3',vizN:48,vizH:100,vizGain:1,vizSmooth:0.5,vizFps:60,vizFft:256,vizLog:true,vizPeaks:false,vizRound:true,vizPulse:false,mini:false,fade:true,resume:true,pos:0,hideW:{}};
  try{ var raw=localStorage.getItem('lp_settings'); if(raw){ var o=JSON.parse(raw); for(var k in o) S[k]=o[k]; } }catch(e){}
  if(!S.hideW||typeof S.hideW!=='object') S.hideW={};
  var noSave=false;
  function save(){ if(noSave) return; try{ localStorage.setItem('lp_settings',JSON.stringify(S)); }catch(e){} }

  function fmt(s){ if(!isFinite(s)) return '0:00'; s=Math.floor(s); var r=s%60; return Math.floor(s/60)+':'+(r<10?'0':'')+r; }
  var toastT;
  function toast(m,ms){ var t=$('toast'); t.textContent=m; t.hidden=false; clearTimeout(toastT); toastT=setTimeout(function(){t.hidden=true;},ms||2500); }

  // ===== ХРАНИЛИЩЕ (IndexedDB) =====
  var DB=null;
  function dbOpen(cb){
    if(!window.indexedDB){ cb(); return; }
    var r=indexedDB.open('local-player',2);
    r.onupgradeneeded=function(){ var d=r.result; if(!d.objectStoreNames.contains('tracks')) d.createObjectStore('tracks',{keyPath:'id'}); if(!d.objectStoreNames.contains('meta')) d.createObjectStore('meta'); };
    r.onsuccess=function(){ DB=r.result; cb(); };
    r.onerror=function(){ cb(); };
  }
  function dbPut(t){
    if(!DB) return;
    try{
      var tx=DB.transaction('tracks','readwrite');
      tx.objectStore('tracks').put({id:t.id,name:t.name,blob:t.file,fav:t.fav,added:t.added});
      tx.onabort=function(){ toast('Не удалось сохранить в хранилище (возможно, мало места)',4500); };
    }catch(e){ toast('Не удалось сохранить: '+(e.message||e),4500); }
  }
  function dbDel(id){ if(!DB) return; try{ DB.transaction('tracks','readwrite').objectStore('tracks')['delete'](id); }catch(e){} }
  function dbClear(){ if(!DB) return; try{ DB.transaction('tracks','readwrite').objectStore('tracks').clear(); }catch(e){} }
  function dbAll(cb){
    if(!DB){ cb([]); return; }
    var out=[];
    try{
      var q=DB.transaction('tracks').objectStore('tracks').openCursor();
      q.onsuccess=function(){ var c=q.result; if(c){ out.push(c.value); c['continue'](); } else cb(out); };
      q.onerror=function(){ cb(out); };
    }catch(e){ cb([]); }
  }
  if(navigator.storage && navigator.storage.persist) navigator.storage.persist();

  // ===== ТРЕКИ =====
  function makeTitle(name){
    var b=name.replace(/\.[^.]+$/,'');
    if(S.clean){
      var c=b.replace(/^\s*\d{1,3}\s*[-._)]\s*/,'').replace(/_/g,' ').replace(/\s+/g,' ').replace(/^\s+|\s+$/g,'');
      if(c) b=c;
    }
    return b;
  }
  function mk(id,name,file,fav,added){ return {id:id,name:name,file:file,title:makeTitle(name),fav:!!fav,added:added||0,url:null}; }
  function cmpName(a,b){
    var x=a.title.toLowerCase(), y=b.title.toLowerCase(), r;
    try{ r=x.localeCompare(y,undefined,{numeric:true,sensitivity:'base'}); }catch(e){ r=x.localeCompare(y); }
    return r;
  }
  function sortTracks(){
    var m=S.sort;
    tracks.sort(function(a,b){
      if(m==='added') return (a.added-b.added)||cmpName(a,b);
      if(m==='addedDesc') return (b.added-a.added)||cmpName(a,b);
      if(m==='nameDesc') return cmpName(b,a);
      return cmpName(a,b);
    });
  }
  function retitle(){
    tracks.forEach(function(t){ t.title=makeTitle(t.name); });
    sortTracks(); render();
    var c=cur(); if(c>=0) titleEl.textContent=tracks[c].title;
  }
  function cur(){ for(var i=0;i<tracks.length;i++) if(tracks[i].id===curId) return i; return -1; }
  function visible(){
    var q=query.toLowerCase();
    return tracks.filter(function(t){
      if(q && t.title.toLowerCase().indexOf(q)===-1) return false;
      if(favOnly && !t.fav) return false;
      return true;
    });
  }

  function addFiles(fl,quiet){
    var have={}, n=0, now=Date.now(); tracks.forEach(function(t){ have[t.id]=1; });
    Array.prototype.forEach.call(fl,function(f){
      if(!(EXT.test(f.name)||(f.type||'').indexOf('audio/')===0)) return;
      var id=f.name+'|'+f.size+'|'+(f.lastModified||0);
      if(have[id]) return; have[id]=1;
      var t=mk(id,f.name,f,false,now+n); tracks.push(t); dbPut(t); n++;
    });
    sortTracks(); render();
    if(n||!quiet) toast(n? 'Добавлено и сохранено: '+n : 'Новых треков нет');
  }

  function render(){
    var st=listEl.scrollTop;
    countEl.textContent='Треков: '+tracks.length;
    listEl.innerHTML=''; var vis=visible();
    vis.forEach(function(t,i){
      var li=document.createElement('li'); if(t.id===curId) li.className='active';
      var n=document.createElement('span'); n.className='n'; n.textContent=i+1;
      var s=document.createElement('span'); s.className='t'; s.textContent=t.title;
      var f=document.createElement('button'); f.className='fav'+(t.fav?' on':''); f.textContent=t.fav?'❤':'♡'; f.title='Избранное';
      f.onclick=function(e){ e.stopPropagation(); t.fav=!t.fav; dbPut(t); render(); };
      var x=document.createElement('button'); x.textContent='✕'; x.title='Удалить';
      x.onclick=function(e){ e.stopPropagation(); removeTrack(t); };
      li.appendChild(n); li.appendChild(s); li.appendChild(f); li.appendChild(x);
      li.onclick=function(){
        if(t.id===curId && audio.dataset.id===curId) playBtn.onclick();
        else play(tracks.indexOf(t));
      };
      listEl.appendChild(li);
    });
    if(!vis.length){
      var e=document.createElement('li'); e.className='empty'; e.style.cursor='default';
      e.innerHTML=tracks.length? 'Ничего не найдено.' : 'Выбери файлы или папку с музыкой.<br>Они сохранятся в приложении и останутся после перезапуска.';
      listEl.appendChild(e);
    }
    listEl.scrollTop=st;
    stats();
  }
  function showActive(){
    var a=listEl.querySelector('li.active'); if(!a) return;
    var r=a.getBoundingClientRect(), lr=listEl.getBoundingClientRect();
    if(r.top<lr.top) listEl.scrollTop-=(lr.top-r.top)+8;
    else if(r.bottom>lr.bottom) listEl.scrollTop+=(r.bottom-lr.bottom)+8;
  }

  function removeTrack(t){
    if(t.id===curId){ audio.pause(); audio.removeAttribute('src'); audio.dataset.id=''; curId=null; S.last=null; S.pos=0; save(); titleEl.textContent='Ничего не играет'; }
    if(t.url) URL.revokeObjectURL(t.url);
    var h=hist.indexOf(t.id); while(h!==-1){ hist.splice(h,1); h=hist.indexOf(t.id); }
    tracks.splice(tracks.indexOf(t),1); dbDel(t.id); render();
  }

  // ===== ВОСПРОИЗВЕДЕНИЕ =====
  var fadeT=null;
  function stopFade(){ if(fadeT){ clearInterval(fadeT); fadeT=null; audio.volume=S.vol; } }
  function fadeOut(done){
    stopFade(); var v=audio.volume, k=0;
    fadeT=setInterval(function(){
      k++; audio.volume=Math.max(0,v*(1-k/20));
      if(k>=20){ clearInterval(fadeT); fadeT=null; audio.pause(); audio.volume=S.vol; if(done) done(); }
    },250);
  }
  function setSrc(t){
    if(!t.url) t.url=URL.createObjectURL(t.file);
    audio.src=t.url; audio.dataset.id=t.id; curId=t.id; titleEl.textContent=t.title;
    audio.defaultPlaybackRate=S.speed; audio.playbackRate=S.speed;
  }
  function play(i,back){
    if(i<0||i>=tracks.length) return;
    var t=tracks[i]; errEl.textContent=''; userStarted=true; stopFade(); pendingSeek=0; if(S.mini) enableFx();
    if(!back && curId && curId!==t.id){ hist.push(curId); if(hist.length>200) hist.shift(); }
    initAudio(); if(ac && ac.state==='suspended') ac.resume();
    setSrc(t);
    audio.play().catch(function(e){ errEl.textContent='Не удалось воспроизвести: '+(e.message||e); });
    S.last=t.id; S.pos=0; save(); render(); showActive();
    if('mediaSession' in navigator){
      try{ navigator.mediaSession.metadata=new MediaMetadata({title:t.title,artist:'Локальный плеер'}); }catch(e){}
    }
  }
  function next(){
    var v=visible(); if(!v.length) return;
    var ct=tracks[cur()], c=v.indexOf(ct), r;
    if(S.shuffle && v.length>1){
      var n=Math.min(4,v.length-2), recent=n>0? hist.slice(-n) : [], tries=0;
      do{ r=v[Math.floor(Math.random()*v.length)]; tries++; }while((r===ct||recent.indexOf(r.id)!==-1)&&tries<30);
      play(tracks.indexOf(r));
    } else play(tracks.indexOf(v[c<0?0:(c+1)%v.length]));
  }
  function prev(){
    if(!tracks.length) return;
    if(audio.currentTime>3){ audio.currentTime=0; return; }
    if(S.shuffle && hist.length){
      var id=hist.pop(), i=-1; for(var k=0;k<tracks.length;k++) if(tracks[k].id===id) i=k;
      if(i>=0){ play(i,true); return; }
    }
    var v=visible(); if(!v.length) return;
    var c=v.indexOf(tracks[cur()]);
    play(tracks.indexOf(v[c<=0?v.length-1:c-1]));
  }
  function skipBy(d){
    if(!audio.src) return;
    var t=audio.currentTime+d, m=audio.duration||0;
    audio.currentTime=Math.max(0,m? Math.min(m-0.1,t) : t);
  }

  $('addFiles').onclick=function(){ $('files').click(); };
  $('sAddFiles').onclick=function(){ $('files').click(); };
  $('sAddAny').onclick=function(){ $('filesAny').click(); };
  $('filesAny').onchange=function(e){ if(!e.target.files.length) toast('Выбор вернул 0 файлов',4000); addFiles(e.target.files); e.target.value=''; };
  $('files').onchange=function(e){ if(!e.target.files.length) toast('Выбор вернул 0 файлов',4000); addFiles(e.target.files); e.target.value=''; };
  $('folder').onchange=function(e){ if(!e.target.files.length) toast('Выбор вернул 0 файлов',4000); addFiles(e.target.files); e.target.value=''; };

  // ===== ПАПКА =====
  var MOBILE=/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent), dirH=null, HAS_DIR=!!window.showDirectoryPicker, HAS_WK=('webkitdirectory' in document.createElement('input'));
  function metaPut(k,v){ if(!DB) return; try{ DB.transaction('meta','readwrite').objectStore('meta').put(v,k); }catch(e){} }
  function metaGet(k,cb){ if(!DB){ cb(null); return; } try{ var q=DB.transaction('meta').objectStore('meta').get(k); q.onsuccess=function(){ cb(q.result||null); }; q.onerror=function(){ cb(null); }; }catch(e){ cb(null); } }
  function dirLabel(){ $('folderBtn').textContent=dirH?'🔄 '+dirH.name:'📁 Папка'; $('dirChange').hidden=!dirH; }
  function scanDir(h){
    var out=[];
    function walk(d){
      var it=d.entries();
      function step(){
        return it.next().then(function(r){
          if(r.done) return;
          var name=r.value[0], e=r.value[1], pr;
          if(e.kind==='file') pr=EXT.test(name)? e.getFile().then(function(f){ out.push(f); }) : Promise.resolve();
          else pr=walk(e);
          return pr.then(step);
        });
      }
      return step();
    }
    return walk(h).then(function(){ return out; });
  }
  function rescan(quiet){
    dirH.queryPermission({mode:'read'}).then(function(p){
      return p==='granted'? p : dirH.requestPermission({mode:'read'});
    }).then(function(p){
      if(p!=='granted'){ toast('Нет доступа к папке'); return; }
      return scanDir(dirH).then(function(fs){ addFiles(fs,quiet); });
    })['catch'](function(){ toast('Не удалось прочитать папку'); });
  }
  function pickDir(){
    window.showDirectoryPicker({mode:'read'}).then(function(h){ dirH=h; metaPut('dir',h); dirLabel(); rescan(); })['catch'](function(){});
  }
  $('folderBtn').onclick=function(){
    if(HAS_DIR){ if(dirH) rescan(); else pickDir(); }
    else if(HAS_WK && !MOBILE) $('folder').click();
    else { toast('Открой папку, нажми и удерживай трек → «Выбрать все». Музыка сохранится навсегда',6000); $('files').click(); }
  };
  $('dirChange').onclick=pickDir;
  $('search').oninput=function(e){ query=e.target.value; render(); };
  $('favF').onclick=function(){ favOnly=!favOnly; this.classList.toggle('on',favOnly); render(); };

  playBtn.onclick=function(){
    var c=cur();
    if(c<0){ var v=visible(); if(v.length) play(tracks.indexOf(v[0])); return; }
    if(!audio.src || audio.dataset.id!==curId){ play(c); return; }
    stopFade(); userStarted=true;
    if(audio.paused){ initAudio(); if(ac&&ac.state==='suspended') ac.resume(); audio.play()['catch'](function(e){ errEl.textContent='Не удалось воспроизвести: '+(e.message||e); }); } else audio.pause();
  };
  $('next').onclick=next; $('prev').onclick=prev;
  $('skBack').onclick=function(){ skipBy(-S.skip); };
  $('skFwd').onclick=function(){ skipBy(S.skip); };
  function syncT(){ shuffleBtn.classList.toggle('on',S.shuffle); repeatBtn.classList.toggle('on',S.repeat); $('sShuffle').checked=S.shuffle; $('sRepeat').checked=S.repeat; }
  shuffleBtn.onclick=function(){ S.shuffle=!S.shuffle; syncT(); save(); };
  $('sShuffle').onchange=function(){ S.shuffle=this.checked; syncT(); save(); };
  $('sRepeat').onchange=function(){ S.repeat=this.checked; syncT(); save(); };
  repeatBtn.onclick=function(){ S.repeat=!S.repeat; syncT(); save(); };
  $('vol').oninput=function(e){ stopFade(); audio.volume=S.vol=parseFloat(e.target.value); save(); };

  var lastT=0, lastSave=Date.now();
  function posState(){
    var ms=navigator.mediaSession;
    if(ms && ms.setPositionState && audio.duration && isFinite(audio.duration)){
      try{ ms.setPositionState({duration:audio.duration,playbackRate:audio.playbackRate||1,position:Math.min(audio.currentTime,audio.duration)}); }catch(e){}
    }
  }
  audio.onplay=function(){ playBtn.textContent='⏸'; errN=0; };
  audio.onpause=function(){ playBtn.textContent='▶'; if(curId){ S.pos=audio.currentTime||0; } save(); posState(); };
  audio.onended=function(){ if(S.repeat){ audio.currentTime=0; audio.play(); } else next(); };
  audio.onerror=function(){
    if(!audio.getAttribute('src')) return;
    errEl.textContent='Этот файл не воспроизводится (формат не поддерживается или файл повреждён).';
    if(userStarted && tracks.length>1 && ++errN<5) setTimeout(function(){ if(audio.error) next(); },900);
  };
  audio.onloadedmetadata=function(){
    durEl.textContent=fmt(audio.duration); lastT=0;
    if(pendingSeek>0 && audio.duration){ audio.currentTime=Math.min(pendingSeek,Math.max(0,audio.duration-1)); pendingSeek=0; }
    posState();
  };
  audio.ontimeupdate=function(){
    var t=audio.currentTime; curEl.textContent=fmt(t);
    var d=t-lastT; lastT=t; if(!audio.paused && d>0 && d<2) S.listen+=d;
    if(Date.now()-lastSave>20000){ lastSave=Date.now(); if(curId) S.pos=t; save(); stats(); }
    if(!seeking && audio.duration && isFinite(audio.duration)) seek.value=Math.round(t/audio.duration*1000);
  };
  audio.onseeked=posState;
  seek.oninput=function(){ seeking=true; curEl.textContent=fmt(isFinite(audio.duration)? seek.value/1000*audio.duration : 0); };
  seek.onchange=function(){ if(audio.duration && isFinite(audio.duration)) audio.currentTime=seek.value/1000*audio.duration; seeking=false; };
  document.addEventListener('visibilitychange',function(){ if(document.hidden && curId){ S.pos=audio.currentTime||0; save(); } });

  if('mediaSession' in navigator){
    var ms=navigator.mediaSession;
    var mh=function(a,f){ try{ ms.setActionHandler(a,f); }catch(e){} };
    mh('play',function(){ audio.play(); });
    mh('pause',function(){ audio.pause(); });
    mh('nexttrack',next);
    mh('previoustrack',prev);
    mh('seekbackward',function(){ skipBy(-S.skip); });
    mh('seekforward',function(){ skipBy(S.skip); });
    mh('seekto',function(d){ if(d && typeof d.seekTime==='number') audio.currentTime=d.seekTime; });
  }

  // ===== ВИДЖЕТЫ =====
  var ac=null, an=null, filters=[], fxOn=false;
  function initAudio(){
    if(ac||S.noFx||!fxOn) return;
    var AC=window.AudioContext||window.webkitAudioContext; if(!AC) return;
    try{
      ac=new AC(); var src=ac.createMediaElementSource(audio);
      filters=[['lowshelf',200],['peaking',1000],['highshelf',4000]].map(function(p){
        var f=ac.createBiquadFilter(); f.type=p[0]; f.frequency.value=p[1]; return f; });
      an=ac.createAnalyser(); an.fftSize=S.vizFft||256; an.smoothingTimeConstant=0.5;
      var node=src; filters.concat([an]).forEach(function(n){ node.connect(n); node=n; });
      node.connect(ac.destination); applyEq();
    }catch(e){ ac=null; }
  }
  function watchdog(n){
    setTimeout(function(){
      if(!an||S.noFx) return;
      if(audio.paused||audio.volume===0){ if(n<8) watchdog(n+1); return; }
      var d=new Float32Array(an.fftSize); an.getFloatTimeDomainData(d); var m=0;
      for(var i=0;i<d.length;i++) m=Math.max(m,Math.abs(d[i]));
      if(m===0){ if(n<3){ watchdog(n+1); return; } S.noFx=true; save(); errEl.textContent='Эффекты глушат звук в этом приложении и отключены. Перезапусти приложение.'; }
    },1500);
  }
  function enableFx(){ if(ac||S.noFx) return; fxOn=true; initAudio(); if(ac) watchdog(0); }
  function applyEq(){ filters.forEach(function(f,i){ f.gain.value=S.eq[i]; }); }
  [0,1,2].forEach(function(i){
    $('eq'+i).value=S.eq[i];
    $('eq'+i).oninput=function(e){ enableFx(); S.eq[i]=parseFloat(e.target.value); applyEq(); save(); };
  });
  $('eqReset').onclick=function(){ S.eq=[0,0,0]; [0,1,2].forEach(function(i){ $('eq'+i).value=0; }); applyEq(); save(); };

  $('speed').value=String(S.speed);
  $('speed').onchange=function(){ S.speed=parseFloat(this.value); audio.defaultPlaybackRate=S.speed; audio.playbackRate=S.speed; save(); };

  var sleepEnd=0, sleepT=null;
  $('sleep').onchange=function(){
    clearInterval(sleepT); var m=parseInt(this.value,10), left=$('sleepLeft');
    if(!m){ left.textContent=''; return; }
    sleepEnd=Date.now()+m*60000;
    sleepT=setInterval(function(){
      var r=sleepEnd-Date.now();
      if(r<=0){
        clearInterval(sleepT); $('sleep').value='0'; left.textContent='';
        if(S.fade && !audio.paused) fadeOut(function(){ toast('Таймер сна: пауза'); });
        else { audio.pause(); toast('Таймер сна: пауза'); }
        return;
      }
      left.textContent='осталось '+fmt(r/1000);
    },1000);
  };

  var WLIST=[['cViz','Визуализатор'],['cEq','Эквалайзер'],['cSpeed','Скорость'],['cSleep','Таймер сна'],['cStats','Статистика']];
  function applyW(){ WLIST.forEach(function(w){ $(w[0]).hidden=!!S.hideW[w[0]]; }); }
  (function(){
    var box=$('wToggles');
    WLIST.forEach(function(w){
      var l=document.createElement('label'); l.className='row';
      var c=document.createElement('input'); c.type='checkbox'; c.checked=!S.hideW[w[0]];
      c.onchange=function(){ S.hideW[w[0]]=!this.checked; applyW(); save(); };
      l.appendChild(c); l.appendChild(document.createTextNode(' '+w[1])); box.appendChild(l);
    });
  })();

  var THEMES=['auto','light','dark','black'], TL={auto:'Авто',light:'Светлая',dark:'Тёмная',black:'Чёрная (AMOLED)'};
  function applyTheme(){
    if(S.theme==='auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme',S.theme);
    $('theme').textContent='🌗 Тема: '+TL[S.theme];
  }
  $('theme').onclick=function(){ S.theme=THEMES[(THEMES.indexOf(S.theme)+1)%THEMES.length]; applyTheme(); save(); };

  // ===== ВНЕШНИЙ ВИД =====
  var COLORS=['#1db954','#1e90ff','#8e44ad','#e5484d','#ff8c00','#f5c518','#00bcd4','#ff4fa3','#9aa0a6'];
  function rgb(h){ return [parseInt(h.substr(1,2),16),parseInt(h.substr(3,2),16),parseInt(h.substr(5,2),16)]; }
  function applyLook(){
    if(!/^#[0-9a-f]{6}$/i.test(S.accent)) S.accent='#1db954';
    var c=rgb(S.accent), lum=(0.299*c[0]+0.587*c[1]+0.114*c[2])/255, st=document.documentElement.style;
    st.setProperty('--accent',S.accent);
    st.setProperty('--accent-text',lum>0.6?'#111111':'#ffffff');
    st.setProperty('--active','rgba('+c[0]+','+c[1]+','+c[2]+',0.16)');
    st.setProperty('--r',S.radius+'px');
    st.setProperty('--pad',S.pad+'px');
    st.setProperty('--fs',S.fs+'px');
    var b=document.body.classList;
    b.toggle('nonum',!S.num); b.toggle('nobtn',!S.btns); b.toggle('novol',!S.showVol); b.toggle('sk',!!S.skb);
    $('skBack').title='−'+S.skip+' с'; $('skFwd').title='+'+S.skip+' с';
    $('sAccent').value=S.accent.toLowerCase();
    var sw=$('swatches').children; for(var i=0;i<sw.length;i++) sw[i].classList.toggle('sel',COLORS[i]===S.accent.toLowerCase());
  }
  COLORS.forEach(function(col){
    var b=document.createElement('button'); b.className='sw'; b.style.background=col; b.title=col;
    b.onclick=function(){ S.accent=col; applyLook(); save(); };
    $('swatches').appendChild(b);
  });
  $('sAccent').oninput=function(){ S.accent=this.value; applyLook(); save(); };

  function bindSel(id,key,num,fn){
    var el=$(id); el.value=String(S[key]);
    el.onchange=function(){ S[key]=num? parseFloat(this.value) : this.value; save(); if(fn) fn(); };
  }
  function bindChk(id,key,fn){
    var el=$(id); el.checked=!!S[key];
    el.onchange=function(){ S[key]=this.checked; save(); if(fn) fn(); };
  }
  bindSel('sRadius','radius',true,applyLook);
  bindSel('sPad','pad',true,applyLook);
  bindSel('sFs','fs',true,applyLook);
  bindSel('sSort','sort',false,function(){ sortTracks(); render(); });
  bindSel('sSkip','skip',true,applyLook);
  bindSel('sVizStyle','vizStyle',false,applyViz);
  bindSel('sVizColor','vizColor',false,applyViz);
  bindSel('sVizN','vizN',true);
  bindSel('sVizH','vizH',true,applyViz);
  bindSel('sVizGain','vizGain',true);
  bindSel('sVizSmooth','vizSmooth',true);
  bindSel('sVizFps','vizFps',true);
  bindSel('sVizFft','vizFft',true,applyViz);
  bindChk('sVizLog','vizLog'); bindChk('sVizPeaks','vizPeaks'); bindChk('sVizRound','vizRound'); bindChk('sVizPulse','vizPulse');
  bindChk('sMini','mini',function(){ if(S.mini) enableFx(); applyViz(); });
  $('sVizColor2').oninput=function(){ S.vizColor2=this.value; save(); };
  bindChk('sNum','num',applyLook);
  bindChk('sBtns','btns',applyLook);
  bindChk('sVol','showVol',applyLook);
  bindChk('sSkb','skb',applyLook);
  bindChk('sResume','resume');
  bindChk('sFade','fade');
  bindChk('sClean','clean',retitle);
  bindChk('sAuto','auto');

  function stats(){
    var mb=0, fav=0; tracks.forEach(function(t){ mb+=t.file.size/1048576; if(t.fav) fav++; });
    var m=Math.floor(S.listen/60), h=Math.floor(m/60);
    $('stats').innerHTML='Треков: '+tracks.length+'<br>Избранных: '+fav+'<br>Прослушано: '+(h? h+' ч ':'')+(m%60)+' мин';
    if(navigator.storage && navigator.storage.estimate){
      navigator.storage.estimate().then(function(e){
        $('storage').textContent='Библиотека: '+mb.toFixed(1)+' МБ · занято приложением: '+(e.usage/1048576).toFixed(1)+' МБ';
      }).catch(function(){});
    } else $('storage').textContent='Библиотека: '+mb.toFixed(1)+' МБ';
  }
  var armT;
  $('clearAll').onclick=function(){
    var b=this;
    if(!b.dataset.arm){ b.dataset.arm=1; b.textContent='Точно удалить всё?'; armT=setTimeout(function(){ b.dataset.arm=''; b.textContent='🗑 Очистить библиотеку'; },3000); return; }
    clearTimeout(armT); b.dataset.arm=''; b.textContent='🗑 Очистить библиотеку';
    audio.pause(); audio.removeAttribute('src'); audio.dataset.id='';
    tracks.forEach(function(t){ if(t.url) URL.revokeObjectURL(t.url); });
    tracks=[]; hist=[]; curId=null; S.last=null; S.pos=0; save(); dbClear(); titleEl.textContent='Ничего не играет'; render(); toast('Библиотека очищена');
  };

  // ===== ВИЗУАЛИЗАТОР (рисует visualizer.js) =====
  var vizOn=!!window.LPViz, vzMain=null, vzMini=null, big=false;
  if(vizOn){ vzMain=LPViz.create($('viz')); vzMini=LPViz.create($('miniViz')); }
  var VSTYLES=[['bars','Столбики'],['mirror','Зеркало'],['line','Линия'],['area','Область'],['wave','Осциллограф'],['circle','Круг'],['dots','Точки']];
  var VCOLORS=[['accent','Акцент'],['rainbow','Радуга'],['gradient','Градиент'],['level','По громкости']];
  function nameOf(list,k){ for(var i=0;i<list.length;i++) if(list[i][0]===k) return list[i][1]; return k; }
  function sizeViz(){
    $('viz').style.height=big? '55vh' : S.vizH+'px';
    if(vzMain) vzMain.resize(); if(vzMini) vzMini.resize();
  }
  function applyViz(){
    $('miniViz').hidden=!(S.mini&&vizOn);
    $('vzName').textContent=nameOf(VSTYLES,S.vizStyle)+' · '+nameOf(VCOLORS,S.vizColor);
    if(an) an.fftSize=S.vizFft||256;
    $('sVizStyle').value=S.vizStyle; $('sVizColor').value=S.vizColor; $('sVizColor2').value=S.vizColor2;
    sizeViz();
  }
  function cycleViz(list,key,d){
    var i=0; for(var j=0;j<list.length;j++) if(list[j][0]===S[key]) i=j;
    S[key]=list[(i+d+list.length)%list.length][0]; save(); applyViz();
  }
  $('vzPrev').onclick=function(){ cycleViz(VSTYLES,'vizStyle',-1); };
  $('vzNext').onclick=function(){ cycleViz(VSTYLES,'vizStyle',1); };
  $('vzColor').onclick=function(){ cycleViz(VCOLORS,'vizColor',1); };
  $('vzBig').onclick=function(){ big=!big; sizeViz(); };
  $('miniViz').onclick=function(){ cycleViz(VSTYLES,'vizStyle',1); };
  window.addEventListener('resize',function(){ sizeViz(); });
  function draw(now){
    requestAnimationFrame(draw);
    if(!vizOn) return;
    var playing=!audio.paused, wOpen=!$('widgets').hidden;
    if(wOpen && !$('cViz').hidden) vzMain.draw(an,playing,S,now);
    if(S.mini && !wOpen && $('settings').hidden) vzMini.draw(an,playing,S,now);
  }
  function toggleW(show){ var w=$('widgets'); w.hidden=!show; $('wBtn').classList.toggle('on',show); if(show){ enableFx(); sizeViz(); stats(); } }
  $('wBtn').onclick=function(){ toggleW($('widgets').hidden); };
  $('wClose').onclick=function(){ toggleW(false); };

  // ===== НАСТРОЙКИ =====
  function toggleS(show){ $('settings').hidden=!show; if(show) stats(); }
  $('setBtn').onclick=function(){ toggleS(true); };
  $('sClose').onclick=function(){ toggleS(false); };
  $('sFolder').onclick=function(){ $('folderBtn').click(); };
  $('sLog').onclick=function(){ showLog(); };
  var rT;
  $('sReset').onclick=function(){
    var b=this;
    if(!b.dataset.arm){ b.dataset.arm=1; b.textContent='Точно сбросить?'; rT=setTimeout(function(){ b.dataset.arm=''; b.textContent='↺ Сбросить настройки'; },3000); return; }
    noSave=true; try{ localStorage.removeItem('lp_settings'); }catch(e){} location.reload();
  };
  $('sVer').textContent='Локальный плеер v'+VERSION;

  // ===== СПИСОК ИЗМЕНЕНИЙ (окно) =====
  $('ver').textContent='v'+VERSION;
  function showLog(){
    var b=$('logBody'); b.innerHTML='';
    CHANGELOG.forEach(function(c){
      var h=document.createElement('h4'); h.textContent='Версия '+c.v+' ';
      var d=document.createElement('span'); d.className='d'; d.textContent=c.d; h.appendChild(d);
      var ul=document.createElement('ul'); c.items.forEach(function(t){ var li=document.createElement('li'); li.textContent=t; ul.appendChild(li); });
      b.appendChild(h); b.appendChild(ul);
    });
    $('modal').hidden=false;
  }
  function closeLog(){ $('modal').hidden=true; S.seen=VERSION; save(); }
  $('logBtn').onclick=showLog; $('ver').onclick=showLog; $('logClose').onclick=closeLog;
  $('modal').onclick=function(e){ if(e.target===this) closeLog(); };

  // ===== СТАРТ =====
  audio.volume=S.vol; $('vol').value=S.vol;
  syncT(); applyLook(); applyW();
  applyTheme(); applyViz(); requestAnimationFrame(draw); render();
  dbOpen(function(){
    $('diag').textContent='v'+VERSION+' · база: '+(DB?'ок':'недоступна')+' · эффекты: '+(S.noFx?'отключены':'ок')+' · папки: '+(HAS_DIR?'да':'нет')+' · '+(MOBILE?'мобильный':'ПК');
    if(navigator.storage&&navigator.storage.persisted) navigator.storage.persisted().then(function(p){ $('diag').textContent+=' · защита от очистки: '+(p?'да':'нет'); });
    dbAll(function(rows){
      rows.forEach(function(r){ tracks.push(mk(r.id,r.name,r.blob,r.fav,r.added)); });
      sortTracks();
      if(S.last && tracks.some(function(t){ return t.id===S.last; })){
        var t=tracks[0]; for(var i=0;i<tracks.length;i++) if(tracks[i].id===S.last) t=tracks[i];
        curId=t.id; titleEl.textContent=t.title;
        if(S.resume){ setSrc(t); pendingSeek=S.pos||0; }
      }
      render(); showActive();
      if(HAS_DIR) metaGet('dir',function(h){
        if(!h) return; dirH=h; dirLabel();
        h.queryPermission({mode:'read'}).then(function(p){ if(p==='granted' && S.auto!==false) rescan(true); }).catch(function(){});
      });
      if(S.seen!==VERSION) showLog();
    });
  });
  $('djBtn').onclick=function(){ if(window.LPDJ && window.LPDJ.open) window.LPDJ.open(); else toast('Не найден dj.js'); };
  window.LP={
    S:S, save:save, toast:toast, fmt:fmt, metaGet:metaGet, metaPut:metaPut,
    tracks:function(){ return tracks; },
    pauseMain:function(){ try{ audio.pause(); }catch(e){} },
    addBlob:function(name,blob){ blob.name=name; blob.lastModified=Date.now(); addFiles([blob]); }
  };
  window.__lpStarted=true;
})();
