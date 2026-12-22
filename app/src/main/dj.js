/* DJ-режим «Локального плеера» (v2.0). Чистый ES5. Нужны: window.LP (создаётся в app.js), dj.css, visualizer.js (необязательно). */
(function(){
  var LP=window.LP;
  window.LPDJ={ open:function(){}, close:function(){}, decks:function(){ return []; } };
  if(!LP) return;

  var S=LP.S, $=function(id){ return document.getElementById(id); };
  if(!S.dj) S.dj={};
  var D=S.dj, DEF={xf:'smooth',range:8,adLen:16,pad:0.8,fx:0.5,latch:false,echo:0.75,zoom:6,mv:0.85}, kk;
  for(kk in DEF) if(D[kk]===undefined) D[kk]=DEF[kk];
  D.auto=false; D.xfPos=0;

  function clamp(v,a,b){ return v<a?a:(v>b?b:v); }
  function dbg(db){ return Math.pow(10,db/20); }
  function fmt(s){ if(!isFinite(s)||s<0) s=0; s=Math.floor(s); var r=s%60; return Math.floor(s/60)+':'+(r<10?'0':'')+r; }
  function colA(){ return S.accent||'#1db954'; }
  function colB(){ return S.vizColor2||'#ff4fa3'; }

  var ac=null, built=false, isOpen=false, decks=[null,null];
  var mixer,gate,gOsc,gLfo,masterG,lim,an,recDest,padG,noiseBuf;
  var eSend,eDelay,eFb,eWet,rSend,conv,rWet,fSend,fDelay,fFb,fLfo,fLfoG,fWet;
  var fxState={E:false,R:false,F:false,G:false};
  var rec=null, recChunks=[], recT=null, recStart=0;
  var vzDj=null, pickFor=0, frameN=0;

  // ===== нажатие и удержание (touch + mouse) =====
  function press(el,down,up){
    var held=false;
    function dn(e){ if(held) return; held=true; if(e.type==='touchstart') e.preventDefault(); down(e); }
    function upf(e){ if(!held) return; held=false; if(up) up(e); }
    el.addEventListener('touchstart',dn,false);
    el.addEventListener('touchend',upf,false);
    el.addEventListener('touchcancel',upf,false);
    el.addEventListener('mousedown',dn,false);
    el.addEventListener('mouseup',upf,false);
    el.addEventListener('mouseleave',upf,false);
  }

  // ===== анализ трека: форма волны и BPM =====
  function crunch(buf){
    var sr=buf.sampleRate, n=buf.length, c0=buf.getChannelData(0), c1=buf.numberOfChannels>1? buf.getChannelData(1) : c0;
    var win=Math.max(1,Math.round(sr/100)), np=Math.floor(n/win), pk=new Float32Array(np), mx=0, i, k, s, m, v, f, j;
    for(i=0;i<np;i++){
      s=i*win; m=0;
      for(k=0;k<win;k++){ v=Math.abs(c0[s+k])+Math.abs(c1[s+k]); if(v>m) m=v; }
      pk[i]=m; if(m>mx) mx=m;
    }
    var peaks=new Uint8Array(np), sc=mx>0? 1/mx : 0;
    for(i=0;i<np;i++) peaks[i]=Math.round(Math.pow(pk[i]*sc,0.75)*255);

    var hop=128, segS=0, segE=n;
    if(n>100*sr){ segS=Math.floor(n/2-45*sr); segE=segS+90*sr; }
    var nf=Math.floor((segE-segS)/hop);
    if(nf<400) return {bpm:0,off:0,peaks:peaks,dur:n/sr};
    var env=new Float32Array(nf), y=0, e, x;
    for(f=0;f<nf;f++){
      e=0; s=segS+f*hop;
      for(j=0;j<hop;j++){ x=(c0[s+j]+c1[s+j])*0.5; y+=0.06*(x-y); e+=(y<0?-y:y); }
      env[f]=e;
    }
    var d=new Float32Array(nf), df;
    for(f=1;f<nf;f++){ df=env[f]-env[f-1]; d[f]=df>0? df : 0; }
    var fr=sr/hop, lmin=Math.floor(60*fr/180), lmax=Math.ceil(60*fr/70), maxLag=lmax*2+2, acf=new Float32Array(maxLag+1), l, sum;
    for(l=lmin;l<=maxLag;l++){ sum=0; for(f=0;f+l<nf;f++) sum+=d[f]*d[f+l]; acf[l]=sum/(nf-l); }
    var bestL=lmin, bestV=-1, sc2;
    for(l=lmin;l<=lmax;l++){ sc2=acf[l]+0.5*acf[2*l]; if(sc2>bestV){ bestV=sc2; bestL=l; } }
    var bpm0=60*fr/bestL, bins=48, hist=new Float32Array(bins), bestS=-1, bestB=bpm0, bestBin=0, b, P, ph, sc3, hb, hbi;
    for(b=bpm0*0.97;b<=bpm0*1.03;b+=0.05){
      P=60*fr/b;
      for(j=0;j<bins;j++) hist[j]=0;
      for(f=0;f<nf;f++){ ph=(f%P)/P; hist[Math.floor(ph*bins)]+=d[f]; }
      sc3=0; hb=0; hbi=0;
      for(j=0;j<bins;j++){ sc3+=hist[j]*hist[j]; if(hist[j]>hb){ hb=hist[j]; hbi=j; } }
      if(sc3>bestS){ bestS=sc3; bestB=b; bestBin=hbi; }
    }
    P=60*fr/bestB;
    var tFirst=segS/sr+((bestBin+0.5)/bins*P)/fr, bpm=bestB;
    while(bpm<80) bpm*=2;
    while(bpm>170) bpm/=2;
    var B=60/bpm, off=tFirst-0.012;
    off=off-Math.floor(off/B)*B;
    return {bpm:Math.round(bpm*100)/100, off:off, peaks:peaks, dur:n/sr};
  }
  function analyze(file,cb){
    if(file.size>90*1048576){ cb(null); return; }
    var fr=new FileReader();
    fr.onerror=function(){ cb(null); };
    fr.onload=function(){
      var OAC=window.OfflineAudioContext||window.webkitOfflineAudioContext, oc=null, sr=11025;
      try{ oc=new OAC(2,sr,sr); }catch(e){ try{ sr=22050; oc=new OAC(2,sr,sr); }catch(e2){ cb(null); return; } }
      var fin=false;
      function ok(buf){ if(fin) return; fin=true; setTimeout(function(){ var r=null; try{ r=crunch(buf); }catch(e){ r=null; } cb(r); },30); }
      function bad(){ if(fin) return; fin=true; cb(null); }
      try{ var p=oc.decodeAudioData(fr.result,ok,bad); if(p&&p.then) p.then(ok,bad); }catch(e){ bad(); }
    };
    fr.readAsArrayBuffer(file);
  }

  // ===== аудио-граф =====
  function mkImpulse(){
    var len=Math.floor(ac.sampleRate*2.4), b=ac.createBuffer(2,len,ac.sampleRate), c, i, dt;
    for(c=0;c<2;c++){ dt=b.getChannelData(c); for(i=0;i<len;i++) dt[i]=(Math.random()*2-1)*Math.pow(1-i/len,2.5); }
    return b;
  }
  function buildGraph(){
    var AC=window.AudioContext||window.webkitAudioContext;
    ac=new AC();
    mixer=ac.createGain(); gate=ac.createGain(); masterG=ac.createGain(); masterG.gain.value=D.mv;
    lim=ac.createDynamicsCompressor(); lim.threshold.value=-4; lim.knee.value=6; lim.ratio.value=12; lim.attack.value=0.003; lim.release.value=0.15;
    an=ac.createAnalyser(); an.fftSize=S.vizFft||256; an.smoothingTimeConstant=0.5;
    mixer.connect(gate); gate.connect(masterG); masterG.connect(lim); lim.connect(an); an.connect(ac.destination);
    if(ac.createMediaStreamDestination){ recDest=ac.createMediaStreamDestination(); lim.connect(recDest); }
    gOsc=ac.createOscillator(); gOsc.type='square'; gOsc.frequency.value=4; gLfo=ac.createGain(); gLfo.gain.value=0;
    gOsc.connect(gLfo); gLfo.connect(gate.gain); gOsc.start(0);
    // эхо
    eSend=ac.createGain(); eSend.gain.value=0; eDelay=ac.createDelay(2); eDelay.delayTime.value=0.375; eFb=ac.createGain(); eFb.gain.value=0.5; eWet=ac.createGain(); eWet.gain.value=0.9;
    mixer.connect(eSend); eSend.connect(eDelay); eDelay.connect(eFb); eFb.connect(eDelay); eDelay.connect(eWet); eWet.connect(masterG);
    // реверб
    rSend=ac.createGain(); rSend.gain.value=0; conv=ac.createConvolver(); conv.buffer=mkImpulse(); rWet=ac.createGain(); rWet.gain.value=0.9;
    mixer.connect(rSend); rSend.connect(conv); conv.connect(rWet); rWet.connect(masterG);
    // фленджер
    fSend=ac.createGain(); fSend.gain.value=0; fDelay=ac.createDelay(0.05); fDelay.delayTime.value=0.004; fFb=ac.createGain(); fFb.gain.value=0.55; fWet=ac.createGain(); fWet.gain.value=0.9;
    fLfo=ac.createOscillator(); fLfo.type='sine'; fLfo.frequency.value=0.3; fLfoG=ac.createGain(); fLfoG.gain.value=0.003;
    fLfo.connect(fLfoG); fLfoG.connect(fDelay.delayTime); fLfo.start(0);
    mixer.connect(fSend); fSend.connect(fDelay); fDelay.connect(fFb); fFb.connect(fDelay); fDelay.connect(fWet); fWet.connect(masterG);
    // пэды
    padG=ac.createGain(); padG.gain.value=D.pad; padG.connect(mixer);
    noiseBuf=ac.createBuffer(1,ac.sampleRate,ac.sampleRate);
    var nd=noiseBuf.getChannelData(0), i; for(i=0;i<nd.length;i++) nd[i]=Math.random()*2-1;
    decks[0]=mkDeck(0); decks[1]=mkDeck(1);
    built=true;
  }
  function mkDeck(i){
    var a=new Audio(); a.preload='auto';
    var d={i:i,a:a,url:null,track:null,peaks:null,bpm:0,off:0,dur:0,cue:0,cues:[null,null,null,null],loop:{a:0,b:0,on:false,n:0},
      pitch:0,key:true,jog:false,jogOn:false,bendF:1,vel:0,lastMove:0,braking:false,prev:false,roll:null,tok:0,ready:false,taps:[],
      kill:{lo:false,mi:false,hi:false},lastBeat:-1,ovData:null,delCue:false};
    var src=ac.createMediaElementSource(a);
    d.trim=ac.createGain(); d.lo=ac.createBiquadFilter(); d.lo.type='lowshelf'; d.lo.frequency.value=250;
    d.mi=ac.createBiquadFilter(); d.mi.type='peaking'; d.mi.frequency.value=1000; d.mi.Q.value=0.9;
    d.hi=ac.createBiquadFilter(); d.hi.type='highshelf'; d.hi.frequency.value=3500;
    d.fil=ac.createBiquadFilter(); d.fil.type='lowpass'; d.fil.frequency.value=22000; d.fil.Q.value=1.5;
    d.vol=ac.createGain(); d.vol.gain.value=0.9; d.xf=ac.createGain();
    d.an=ac.createAnalyser(); d.an.fftSize=256; d.buf=new Uint8Array(256);
    src.connect(d.trim); d.trim.connect(d.lo); d.lo.connect(d.mi); d.mi.connect(d.hi); d.hi.connect(d.fil); d.fil.connect(d.vol);
    d.vol.connect(d.an); d.vol.connect(d.xf); d.xf.connect(mixer);
    a.onplay=function(){ updPlay(d); }; a.onpause=function(){ updPlay(d); }; a.onended=function(){ updPlay(d); };
    a.onloadedmetadata=function(){ if(isFinite(a.duration)) d.dur=a.duration; refreshInfo(d); };
    a.onerror=function(){ if(d.track) LP.toast('Не удалось открыть трек в деке '+(i?'B':'A')); };
    return d;
  }

  // ===== темп, питч =====
  function setRate(d){
    var r=clamp((1+d.pitch/100)*d.bendF,0.0625,4), kp=d.key&&!d.jog;
    try{ d.a.playbackRate=r; d.a.defaultPlaybackRate=r; }catch(e){}
    try{ d.a.preservesPitch=kp; d.a.webkitPreservesPitch=kp; d.a.mozPreservesPitch=kp; }catch(e2){}
  }
  function curRate(d){ return (1+d.pitch/100)*(d.bendF||1); }
  function curBpm(d){ return d.bpm? d.bpm*(1+d.pitch/100) : 0; }
  function setPitchPct(d,p){
    d.pitch=clamp(p,-D.range,D.range);
    $('dPitch'+d.i).value=Math.round(d.pitch/D.range*1000);
    $('dPv'+d.i).textContent=(d.pitch>=0?'+':'')+d.pitch.toFixed(1)+'%';
    setRate(d); refreshInfo(d);
  }
  function updPlay(d){
    var b=$('dPlay'+d.i); if(!b) return;
    b.textContent=d.a.paused? '▶' : '⏸';
    b.classList.toggle('on',!d.a.paused);
  }
  function refreshInfo(d){
    var i=d.i;
    $('dT'+i).textContent=d.track? d.track.title : '— пусто —';
    var bp=curBpm(d);
    $('dBpm'+i).textContent=d.track? (!d.ready? '…' : (bp? bp.toFixed(1) : '--.-')) : '--.-';
    $('dKey'+i).classList.toggle('on',d.key);
  }
  function saveUser(d){
    if(!d.track) return;
    LP.metaPut('dj:'+d.track.id,{bpm:d.bpm,off:d.off,cues:d.cues});
  }

  // ===== загрузка трека в деку =====
  function loadDeck(i,t){
    var d=decks[i];
    d.a.pause(); d.tok++; var tok=d.tok;
    if(d.url){ try{ URL.revokeObjectURL(d.url); }catch(e){} }
    d.track=t; d.url=URL.createObjectURL(t.file); d.a.src=d.url; d.a.load();
    d.peaks=null; d.bpm=0; d.off=0; d.dur=0; d.cue=0; d.cues=[null,null,null,null]; d.loop={a:0,b:0,on:false,n:0}; d.ready=false; d.ovData=null; d.lastBeat=-1;
    d.bendF=1; d.jog=false; setPitchPct(d,0); updPlay(d); refreshInfo(d);
    function done(an){
      if(tok!==d.tok) return;
      if(an&&an.peaks){ d.peaks=an.peaks; d.bpm=an.bpm||0; d.off=an.off||0; if(an.dur) d.dur=an.dur; }
      LP.metaGet('dj:'+t.id,function(u){
        if(tok!==d.tok) return;
        if(u){ if(u.bpm) d.bpm=u.bpm; if(typeof u.off==='number') d.off=u.off; if(u.cues&&u.cues.length===4) d.cues=u.cues; }
        d.ready=true; buildOv(d); refreshInfo(d); drawCuePads(d);
      });
    }
    LP.metaGet('an:'+t.id,function(cached){
      if(tok!==d.tok) return;
      if(cached&&cached.peaks){ done(cached); return; }
      analyze(t.file,function(res){
        if(tok!==d.tok) return;
        if(res) LP.metaPut('an:'+t.id,res);
        else LP.toast('Не удалось проанализировать трек (BPM и волна недоступны)',3500);
        done(res);
      });
    });
    drawCuePads(d);
  }

  // ===== транспорт =====
  function resumeCtx(){ if(ac&&ac.state==='suspended') ac.resume(); }
  function playPause(d){
    if(!d.track) return; resumeCtx();
    if(d.a.paused){ var p=d.a.play(); if(p&&p['catch']) p['catch'](function(e){ LP.toast('Не удалось воспроизвести: '+(e.message||e)); }); }
    else d.a.pause();
  }
  function cueDown(d){
    if(!d.track) return; resumeCtx();
    if(!d.a.paused){ d.a.pause(); d.a.currentTime=d.cue; return; }
    if(Math.abs(d.a.currentTime-d.cue)<0.06){ d.prev=true; d.a.play(); } else d.cue=d.a.currentTime;
  }
  function cueUp(d){ if(d.prev){ d.prev=false; d.a.pause(); d.a.currentTime=d.cue; } }
  function brake(d){
    if(d.a.paused||d.braking) return;
    d.braking=true; d.jog=true;
    var k=0, iv=setInterval(function(){
      k++; d.bendF=Math.max(0.0625/(1+d.pitch/100),1-k/12); setRate(d);
      if(k>=12){ clearInterval(iv); d.a.pause(); d.bendF=1; d.jog=false; d.braking=false; setRate(d); updPlay(d); }
    },70);
  }
  function syncDeck(d){
    var o=decks[1-d.i];
    if(!d.track||!o.track||!d.bpm||!o.bpm){ LP.toast('Для SYNC нужны BPM обоих треков'); return; }
    var tgt=curBpm(o)/d.bpm, folded=false;
    while(tgt>1.41){ tgt/=2; folded=true; }
    while(tgt<0.71){ tgt*=2; folded=true; }
    var pct=(tgt-1)*100;
    if(Math.abs(pct)>D.range){ LP.toast('Нужен питч шире ±'+D.range+'%, ограничил'); }
    setPitchPct(d,pct);
    if(!folded){
      var bo=(o.a.currentTime-o.off)/(60/o.bpm), bd=(d.a.currentTime-d.off)/(60/d.bpm);
      var diff=(bd-Math.floor(bd))-(bo-Math.floor(bo));
      if(diff>0.5) diff-=1; if(diff<-0.5) diff+=1;
      d.a.currentTime=Math.max(0,d.a.currentTime-diff*(60/d.bpm));
    }
  }

  // ===== джог / скрэтч =====
  function jogMove(d,dsec,dt){
    if(d.a.paused){ d.a.currentTime=clamp(d.a.currentTime+dsec,0,d.dur||1e9); return; }
    var v=dsec/dt; d.vel=d.vel*0.5+v*0.5; d.lastMove=Date.now(); applyJog(d);
  }
  function applyJog(d){
    var base=(1+d.pitch/100);
    d.bendF=clamp(d.vel/base,0.0625/base,4/base); setRate(d);
  }
  function jogDown(d){
    if(!d.track) return;
    d.jogOn=true; d.vel=0; d.lastMove=Date.now();
    if(!d.a.paused){ d.jog=true; applyJog(d); }
  }
  function jogUp(d){
    d.jogOn=false;
    if(d.jog){ d.jog=false; d.bendF=1; d.vel=0; setRate(d); }
  }
  function bindJog(d){
    var plat=$('dP'+d.i), wv=$('dW'+d.i), last=null, lastT=0, mode='';
    function pt(e){ var t=(e.touches&&e.touches[0])? e.touches[0] : ((e.changedTouches&&e.changedTouches[0])? e.changedTouches[0] : e); return t; }
    function angOf(e){ var t=pt(e), r=plat.getBoundingClientRect(); return Math.atan2(t.clientY-(r.top+r.height/2),t.clientX-(r.left+r.width/2)); }
    function down(m){ return function(e){ if(e.type==='touchstart') e.preventDefault(); mode=m; last=(m==='p')? angOf(e) : pt(e).clientX; lastT=Date.now(); jogDown(d); }; }
    function move(e){
      if(!d.jogOn) return;
      if(e.type==='touchmove') e.preventDefault();
      var now=Date.now(), dt=Math.max(8,now-lastT)/1000, dsec;
      if(mode==='p'){
        var a=angOf(e), da=a-last; if(da>Math.PI) da-=2*Math.PI; if(da<-Math.PI) da+=2*Math.PI;
        last=a; dsec=da/(2*Math.PI)*1.8;
      } else {
        var x=pt(e).clientX, dx=x-last; last=x; dsec=-dx/wv.clientWidth*D.zoom;
      }
      lastT=now; jogMove(d,dsec,dt);
    }
    function up(){ if(d.jogOn) jogUp(d); }
    var tgt=[['p',plat],['w',wv]], k;
    for(k=0;k<2;k++){
      (function(m,el){
        el.addEventListener('touchstart',down(m),false);
        el.addEventListener('touchmove',move,false);
        el.addEventListener('touchend',up,false);
        el.addEventListener('touchcancel',up,false);
        el.addEventListener('mousedown',down(m),false);
      })(tgt[k][0],tgt[k][1]);
    }
    document.addEventListener('mousemove',move,false);
    document.addEventListener('mouseup',up,false);
  }

  // ===== петли, хот-кью, сетка =====
  function curBeat(d){ return 60/d.bpm; }
  function beatLoop(d,n){
    if(!d.bpm){ LP.toast('Нет BPM для автопетли'); return; }
    if(d.loop.on && d.loop.n===n){ d.loop.on=false; return; }
    var bs=curBeat(d), t=d.a.currentTime, k=Math.floor((t-d.off)/bs+0.15), st=d.off+k*bs;
    d.loop.a=Math.max(0,st); d.loop.b=d.loop.a+n*bs; d.loop.on=true; d.loop.n=n;
    if(t>=d.loop.b) d.a.currentTime=d.loop.a;
  }
  function rollDown(d,n){
    if(!d.bpm||!d.track) return;
    d.roll={t0:Date.now(),p0:d.a.currentTime,was:d.loop.on,la:d.loop.a,lb:d.loop.b,ln:d.loop.n};
    var bs=curBeat(d), t=d.a.currentTime, k=Math.floor((t-d.off)/bs+0.15), st=d.off+k*bs;
    d.loop.a=Math.max(0,st); d.loop.b=d.loop.a+n*bs; d.loop.on=true; d.loop.n=0;
  }
  function rollUp(d){
    var r=d.roll; if(!r) return; d.roll=null;
    d.loop.on=r.was; d.loop.a=r.la; d.loop.b=r.lb; d.loop.n=r.ln;
    d.a.currentTime=clamp(r.p0+(Date.now()-r.t0)/1000*curRate(d),0,d.dur||1e9);
  }
  function cuePad(d,k){
    if(!d.track) return;
    if(d.delCue){ d.cues[k]=null; saveUser(d); drawCuePads(d); return; }
    if(d.cues[k]===null){ d.cues[k]=d.a.currentTime; saveUser(d); drawCuePads(d); }
    else { d.a.currentTime=d.cues[k]; }
  }
  function drawCuePads(d){
    var k, b;
    for(k=0;k<4;k++){
      b=$('dHc'+d.i+'_'+k); if(!b) continue;
      b.textContent=(d.cues[k]===null)? ('○ '+(k+1)) : ('● '+fmt(d.cues[k]));
      b.classList.toggle('set',d.cues[k]!==null);
    }
  }
  function tapTempo(d){
    var now=Date.now(), tp=d.taps;
    if(tp.length&&now-tp[tp.length-1]>2000) tp.length=0;
    tp.push(now); if(tp.length>8) tp.shift();
    if(tp.length>=3){
      var iv=(tp[tp.length-1]-tp[0])/(tp.length-1)/1000, meas=60/iv;
      d.bpm=Math.round(meas/(1+d.pitch/100)*10)/10; refreshInfo(d); saveUser(d);
    }
  }

  // ===== микшер =====
  function applyXf(){
    var t=(D.xfPos+1)/2, gA, gB;
    if(D.xf==='sharp'){ gA=Math.min(1,(1-t)*5); gB=Math.min(1,t*5); }
    else if(D.xf==='cut'){ gA=t>0.97? 0 : 1; gB=t<0.03? 0 : 1; }
    else { gA=Math.cos(t*Math.PI/2); gB=Math.sin(t*Math.PI/2); }
    var now=ac.currentTime;
    decks[0].xf.gain.setTargetAtTime(gA,now,0.01); decks[1].xf.gain.setTargetAtTime(gB,now,0.01);
    decks[0].xfv=gA; decks[1].xfv=gB;
    $('djXf').value=Math.round(D.xfPos*100);
  }
  function applyEq(d){
    var i=d.i, lo=parseFloat($('dLo'+i).value), mi=parseFloat($('dMi'+i).value), hi=parseFloat($('dHi'+i).value);
    d.lo.gain.value=d.kill.lo? -40 : lo; d.mi.gain.value=d.kill.mi? -40 : mi; d.hi.gain.value=d.kill.hi? -40 : hi;
    $('dLoK'+i).classList.toggle('on',d.kill.lo); $('dMiK'+i).classList.toggle('on',d.kill.mi); $('dHiK'+i).classList.toggle('on',d.kill.hi);
    $('dLov'+i).textContent=lo.toFixed(0); $('dMiv'+i).textContent=mi.toFixed(0); $('dHiv'+i).textContent=hi.toFixed(0);
  }
  function applyFilter(d){
    var v=parseFloat($('dFil'+d.i).value);
    if(Math.abs(v)<0.04){ d.fil.type='lowpass'; d.fil.frequency.value=22000; }
    else if(v<0){ d.fil.type='lowpass'; d.fil.frequency.value=22000*Math.pow(0.0125,-v); }
    else { d.fil.type='highpass'; d.fil.frequency.value=20*Math.pow(150,v); }
    $('dFilv'+d.i).textContent=(Math.abs(v)<0.04)? 'выкл' : (v<0? 'LP':'HP');
  }
  function applyVol(d){
    var v=parseFloat($('dVol'+d.i).value), t=parseFloat($('dTrim'+d.i).value);
    d.vol.gain.value=v; d.trim.gain.value=dbg(t);
    $('dVolv'+d.i).textContent=Math.round(v*100); $('dTrimv'+d.i).textContent=(t>0?'+':'')+t.toFixed(0)+'дБ';
  }

  // ===== эффекты =====
  function mbpm(){
    var best=null, i;
    for(i=0;i<2;i++){ var d=decks[i]; if(d&&d.track&&!d.a.paused&&d.bpm&&(!best||(d.xfv||0)>(best.xfv||0))) best=d; }
    return best? curBpm(best) : 120;
  }
  function ramp(p,v){ var t=ac.currentTime; p.cancelScheduledValues(t); p.setTargetAtTime(v,t,0.02); }
  function fxSet(n,on){
    fxState[n]=on; var amt=D.fx;
    if(n==='E'){ if(on) eDelay.delayTime.value=clamp(D.echo*60/mbpm(),0.05,1.9); ramp(eSend.gain,on? amt : 0); }
    else if(n==='R') ramp(rSend.gain,on? amt : 0);
    else if(n==='F') ramp(fSend.gain,on? amt : 0);
    else if(n==='G'){
      if(on){ gOsc.frequency.value=mbpm()/60*2; ramp(gate.gain,0.5); ramp(gLfo.gain,0.5*(0.3+0.7*amt)); }
      else { ramp(gate.gain,1); ramp(gLfo.gain,0); }
    }
    $('fx'+n).classList.toggle('on',on);
  }
  function bindFx(){
    var names=['E','R','F','G'], k;
    for(k=0;k<4;k++){
      (function(n){
        press($('fx'+n),function(){ if(D.latch) fxSet(n,!fxState[n]); else fxSet(n,true); },function(){ if(!D.latch) fxSet(n,false); });
      })(names[k]);
    }
  }

  // ===== сэмплер (синтез, без файлов) =====
  var PADS=['KICK','SNARE','HAT','CLAP','HORN','SIREN','LASER','RISER'];
  function env(g,t,a,dec,peak){ g.gain.setValueAtTime(0.0001,t); g.gain.linearRampToValueAtTime(peak,t+a); g.gain.exponentialRampToValueAtTime(0.0001,t+a+dec); }
  function noise(t,dur,type,f,q,a,dec,peak){
    var s=ac.createBufferSource(); s.buffer=noiseBuf; s.loop=true;
    var fl=ac.createBiquadFilter(); fl.type=type; fl.frequency.value=f; fl.Q.value=q;
    var g=ac.createGain(); env(g,t,a,dec,peak);
    s.connect(fl); fl.connect(g); g.connect(padG); s.start(t); s.stop(t+dur);
  }
  function tone(t,type,f0,f1,dur,a,dec,peak,cutoff){
    var o=ac.createOscillator(), g=ac.createGain(), out=g;
    o.type=type; o.frequency.setValueAtTime(f0,t);
    if(f1!==f0) o.frequency.exponentialRampToValueAtTime(f1,t+dur);
    env(g,t,a,dec,peak);
    if(cutoff){ var lp=ac.createBiquadFilter(); lp.type='lowpass'; lp.frequency.value=cutoff; o.connect(lp); lp.connect(g); }
    else o.connect(g);
    g.connect(padG); o.start(t); o.stop(t+dur+0.05); return o;
  }
  function playPad(k){
    if(!built) return; resumeCtx();
    var t=ac.currentTime+0.005, j;
    if(k===0){ tone(t,'sine',160,40,0.2,0.003,0.35,1.0); }
    else if(k===1){ noise(t,0.3,'bandpass',1800,0.8,0.002,0.2,0.7); tone(t,'triangle',220,120,0.12,0.002,0.12,0.5); }
    else if(k===2){ noise(t,0.1,'highpass',7000,0.7,0.001,0.05,0.5); }
    else if(k===3){ for(j=0;j<3;j++) noise(t+j*0.012,0.04,'bandpass',1100,1.5,0.001,0.02,0.6); noise(t+0.036,0.25,'bandpass',1100,1.2,0.001,0.16,0.55); }
    else if(k===4){ var fr=[466,587,698]; for(j=0;j<3;j++) tone(t,'sawtooth',fr[j],fr[j],0.9,0.02,0.75,0.22,2800); }
    else if(k===5){ var so=tone(t,'sine',900,900,1.4,0.05,1.3,0.45), lf=ac.createOscillator(), lg=ac.createGain(); lf.frequency.value=3; lg.gain.value=320; lf.connect(lg); lg.connect(so.frequency); lf.start(t); lf.stop(t+1.5); }
    else if(k===6){ tone(t,'sawtooth',2600,120,0.3,0.002,0.3,0.5,6000); }
    else if(k===7){
      var s=ac.createBufferSource(); s.buffer=noiseBuf; s.loop=true;
      var bp=ac.createBiquadFilter(); bp.type='bandpass'; bp.Q.value=3; bp.frequency.setValueAtTime(300,t); bp.frequency.exponentialRampToValueAtTime(9000,t+2);
      var g=ac.createGain(); g.gain.setValueAtTime(0.0001,t); g.gain.linearRampToValueAtTime(0.9,t+1.9); g.gain.linearRampToValueAtTime(0.0001,t+2.1);
      s.connect(bp); bp.connect(g); g.connect(padG); s.start(t); s.stop(t+2.2);
    }
  }

  // ===== запись микса =====
  function recToggle(){
    if(!built||!recDest||!window.MediaRecorder){ LP.toast('Запись микса не поддерживается в этом приложении',3500); return; }
    if(rec){ try{ rec.stop(); }catch(e){} return; }
    var types=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/webm','audio/mp4'], mt='', i, r;
    for(i=0;i<types.length;i++){ if(MediaRecorder.isTypeSupported&&MediaRecorder.isTypeSupported(types[i])){ mt=types[i]; break; } }
    try{ r=mt? new MediaRecorder(recDest.stream,{mimeType:mt}) : new MediaRecorder(recDest.stream); }
    catch(e){ LP.toast('Не удалось начать запись: '+(e.message||e),3500); return; }
    recChunks=[]; rec=r;
    r.ondataavailable=function(e){ if(e.data&&e.data.size) recChunks.push(e.data); };
    r.onstop=function(){
      clearInterval(recT); $('djRecT').textContent=''; $('djRec').classList.remove('on'); $('djRec').textContent='⏺ REC'; rec=null;
      var type=r.mimeType||mt||'audio/webm', blob=new Blob(recChunks,{type:type}), ext=type.indexOf('mp4')>=0? 'm4a' : (type.indexOf('ogg')>=0? 'ogg' : 'webm'), dt=new Date();
      function z(n){ return (n<10?'0':'')+n; }
      var name='Микс '+z(dt.getDate())+'.'+z(dt.getMonth()+1)+' '+z(dt.getHours())+'-'+z(dt.getMinutes())+'.'+ext;
      recChunks=[];
      if(blob.size>0){ LP.addBlob(name,blob); LP.toast('Микс сохранён в библиотеку: '+name,4500); } else LP.toast('Запись пустая');
    };
    r.start(1000); recStart=Date.now();
    $('djRec').classList.add('on'); $('djRec').textContent='⏹ СТОП';
    recT=setInterval(function(){ $('djRecT').textContent=fmt((Date.now()-recStart)/1000); },500);
  }

  // ===== AutoDJ =====
  var ad={busy:false,iv:null,fadeIv:null};
  function pickNext(cur){
    var tr=LP.tracks(); if(tr.length<2) return null;
    var idx=cur? tr.indexOf(cur) : -1, k;
    if(S.shuffle){ do{ k=Math.floor(Math.random()*tr.length); }while(k===idx); return tr[k]; }
    return tr[(idx+1)%tr.length];
  }
  function autoStart(){
    var tr=LP.tracks();
    if(tr.length<2){ LP.toast('Для AutoDJ нужно минимум 2 трека в библиотеке',3500); D.auto=false; $('djAuto').classList.remove('on'); return; }
    ad.busy=false;
    if(!decks[0].track&&!decks[1].track){ loadDeck(0,pickNext(null)); D.xfPos=-1; applyXf(); waitReady(decks[0],function(){ decks[0].a.currentTime=decks[0].bpm? decks[0].off : 0; playPause(decks[0]); }); }
    clearInterval(ad.iv); ad.iv=setInterval(autoTick,300);
  }
  function autoStop(){ clearInterval(ad.iv); ad.iv=null; }
  function waitReady(d,cb){
    var n=0, iv=setInterval(function(){ n++; if(d.ready||n>40){ clearInterval(iv); cb(); } },200);
  }
  function autoTick(){
    if(!D.auto||!built||ad.busy) return;
    var lead=null, i;
    for(i=0;i<2;i++){ var d=decks[i]; if(d.track&&!d.a.paused&&(!lead||(d.xfv||0)>(lead.xfv||0))) lead=d; }
    if(!lead) return;
    var o=decks[1-lead.i], dur=lead.dur||lead.a.duration||0;
    if(!dur||!isFinite(dur)) return;
    var remReal=(dur-lead.a.currentTime)/curRate(lead);
    if(remReal<=D.adLen+1.5 && o.a.paused) transition(lead,o);
  }
  function transition(lead,o){
    ad.busy=true;
    var nx=pickNext(lead.track); if(!nx){ ad.busy=false; return; }
    loadDeck(o.i,nx);
    waitReady(o,function(){
      if(!D.auto){ ad.busy=false; return; }
      if(lead.bpm&&o.bpm){
        var tg=curBpm(lead)/o.bpm; while(tg>1.41) tg/=2; while(tg<0.71) tg*=2;
        setPitchPct(o,clamp((tg-1)*100,-D.range,D.range));
      }
      o.a.currentTime=o.bpm? o.off : 0;
      var wait=0.05;
      if(lead.bpm&&o.bpm){
        var bs=60/lead.bpm, nb=lead.off+Math.ceil((lead.a.currentTime-lead.off)/bs)*bs;
        wait=Math.max(0.05,(nb-lead.a.currentTime)/curRate(lead)-0.06);
        if(wait>bs*2) wait=0.05;
      }
      setTimeout(function(){
        if(!D.auto){ ad.busy=false; return; }
        playPause(o);
        var from=D.xfPos, to=lead.i===0? 1 : -1, steps=Math.max(10,D.adLen*10), k=0;
        clearInterval(ad.fadeIv);
        ad.fadeIv=setInterval(function(){
          k++; D.xfPos=from+(to-from)*(k/steps); applyXf();
          if(k>=steps){ clearInterval(ad.fadeIv); lead.a.pause(); lead.a.currentTime=lead.cue; ad.busy=false; }
        },100);
      },wait*1000);
    });
  }

  // ===== рисование =====
  function buildOv(d){
    var cv=$('dO'+d.i), W=cv.clientWidth||300, i, k, m, s, e;
    if(!d.peaks){ d.ovData=null; return; }
    d.ovData=new Uint8Array(W);
    var per=d.peaks.length/W;
    for(i=0;i<W;i++){
      s=Math.floor(i*per); e=Math.max(s+1,Math.floor((i+1)*per)); m=0;
      for(k=s;k<e&&k<d.peaks.length;k++) if(d.peaks[k]>m) m=d.peaks[k];
      d.ovData[i]=m;
    }
    d.ovW=W;
  }
  function sizeCanvas(cv){
    var dpr=Math.min(2,window.devicePixelRatio||1), w=cv.clientWidth||300, h=cv.clientHeight||50, x=cv.getContext('2d');
    cv.width=Math.round(w*dpr); cv.height=Math.round(h*dpr); x.setTransform(dpr,0,0,dpr,0,0);
    return {x:x,w:w,h:h};
  }
  function resizeAll(){
    var i, r;
    for(i=0;i<2;i++){
      var d=decks[i]; if(!d) continue;
      r=sizeCanvas($('dW'+i)); d.wx=r.x; d.ww=r.w; d.wh=r.h;
      r=sizeCanvas($('dO'+i)); d.ox=r.x; d.ow=r.w; d.oh=r.h;
      d.px=$('dP'+i).getContext('2d');
      buildOv(d);
    }
    if(vzDj){ $('djViz').style.height='56px'; vzDj.resize(); }
  }
  function drawWave(d){
    var x=d.wx, W=d.ww, H=d.wh, mid=H/2, win=D.zoom, t=d.a.currentTime, px, k;
    x.clearRect(0,0,W,H);
    if(!d.track){ return; }
    if(!d.peaks){ x.fillStyle='rgba(128,128,128,.6)'; x.font='12px sans-serif'; x.fillText(d.ready? 'Нет данных волны' : 'Анализ…',10,mid+4); }
    else {
      x.fillStyle=d.col; var idx, hh, tt;
      for(px=0;px<W;px+=2){
        tt=t+(px-W/2)/W*win; idx=Math.floor(tt*100);
        if(idx<0||idx>=d.peaks.length) continue;
        hh=d.peaks[idx]/255*(mid-2); x.globalAlpha=px<W/2? 0.45 : 0.95;
        x.fillRect(px,mid-hh,1.6,hh*2);
      }
      x.globalAlpha=1;
    }
    if(d.bpm){
      var bs=60/d.bpm, k0=Math.ceil((t-win/2-d.off)/bs), k1=Math.floor((t+win/2-d.off)/bs), bx, bar;
      for(k=k0;k<=k1;k++){
        bar=(((k%4)+4)%4)===0; bx=(d.off+k*bs-t)/win*W+W/2;
        x.fillStyle=bar? 'rgba(255,255,255,.8)' : 'rgba(255,255,255,.3)'; x.fillRect(bx,0,bar?2:1,H);
      }
    }
    if(d.loop.on||d.roll){
      var lx0=(d.loop.a-t)/win*W+W/2, lx1=(d.loop.b-t)/win*W+W/2;
      x.fillStyle='rgba(255,200,0,.25)'; x.fillRect(lx0,0,lx1-lx0,H);
      x.fillStyle='rgba(255,200,0,.9)'; x.fillRect(lx0,0,2,H); x.fillRect(lx1-2,0,2,H);
    }
    var cm, cc=['#ff5a5a','#ffc233','#4cd964','#4aa8ff'], cx;
    for(k=0;k<4;k++){
      if(d.cues[k]===null) continue; cx=(d.cues[k]-t)/win*W+W/2; if(cx<-4||cx>W+4) continue;
      x.fillStyle=cc[k]; x.fillRect(cx,0,2,H); x.fillRect(cx,0,10,10); x.fillStyle='#000'; x.font='bold 8px sans-serif'; x.fillText(String(k+1),cx+2,8);
    }
    cx=(d.cue-t)/win*W+W/2;
    if(cx>=0&&cx<=W){ x.fillStyle='#ff8a00'; x.beginPath(); x.moveTo(cx,H); x.lineTo(cx+6,H); x.lineTo(cx,H-8); x.closePath(); x.fill(); }
    x.fillStyle='#fff'; x.fillRect(W/2-1,0,2,H);
  }
  function drawOv(d){
    var x=d.ox, W=d.ow, H=d.oh, i, dur=d.dur||(d.a.duration||0), t=d.a.currentTime;
    x.clearRect(0,0,W,H);
    if(!d.ovData||!dur){ x.fillStyle='rgba(128,128,128,.25)'; x.fillRect(0,H/2-1,W,2); return; }
    var pos=t/dur*W, hh;
    x.fillStyle=d.col;
    for(i=0;i<d.ovW&&i<W;i++){ hh=Math.max(1,d.ovData[i]/255*(H/2-1)); x.globalAlpha=i<pos? 0.95 : 0.4; x.fillRect(i,H/2-hh,1,hh*2); }
    x.globalAlpha=1;
    if(d.loop.on){ x.fillStyle='rgba(255,200,0,.4)'; x.fillRect(d.loop.a/dur*W,0,Math.max(2,(d.loop.b-d.loop.a)/dur*W),H); }
    var cc=['#ff5a5a','#ffc233','#4cd964','#4aa8ff'], k;
    for(k=0;k<4;k++) if(d.cues[k]!==null){ x.fillStyle=cc[k]; x.fillRect(d.cues[k]/dur*W,0,2,H); }
    x.fillStyle='#fff'; x.fillRect(pos-1,0,2,H);
  }
  function drawPlat(d){
    var x=d.px, c=$('dP'+d.i), s=c.width, r=s/2, ang=d.a.currentTime*0.5556*2*Math.PI, k;
    x.clearRect(0,0,s,s); x.save(); x.translate(r,r);
    x.beginPath(); x.arc(0,0,r-3,0,6.2832); x.fillStyle='#101014'; x.fill();
    x.lineWidth=3; x.strokeStyle=d.a.paused? 'rgba(128,128,128,.5)' : d.col; x.stroke();
    x.rotate(ang);
    x.lineWidth=1; x.strokeStyle='rgba(255,255,255,.07)';
    for(k=r*0.42;k<r-8;k+=5){ x.beginPath(); x.arc(0,0,k,0,6.2832); x.stroke(); }
    x.beginPath(); x.arc(0,0,r*0.36,0,6.2832); x.fillStyle=d.col; x.fill();
    x.fillStyle='rgba(0,0,0,.35)'; x.beginPath(); x.arc(0,0,r*0.06,0,6.2832); x.fill();
    x.strokeStyle='rgba(255,255,255,.9)'; x.lineWidth=5; x.lineCap='round'; x.beginPath(); x.moveTo(r*0.45,0); x.lineTo(r-10,0); x.stroke();
    x.restore();
  }
  function levOf(an2,buf){ an2.getByteTimeDomainData(buf); var m=0, i, v; for(i=0;i<buf.length;i++){ v=Math.abs(buf[i]-128); if(v>m) m=v; } return m/128; }

  var lastDraw=0;
  function tick(now){
    if(!isOpen) return;
    requestAnimationFrame(tick);
    now=now||Date.now(); frameN++;
    var i, d, t, bs, k, idx;
    for(i=0;i<2;i++){
      d=decks[i];
      // цикл
      if(d.loop.on&&!d.a.paused&&d.a.currentTime>=d.loop.b-0.005) d.a.currentTime=d.loop.a;
      // затухание скорости джога, если палец не двигается
      if(d.jogOn&&d.jog&&Date.now()-d.lastMove>50){ d.vel*=0.7; applyJog(d); }
      t=d.a.currentTime;
      $('dTime'+i).textContent=fmt(t);
      $('dRem'+i).textContent='-'+fmt((d.dur||d.a.duration||0)-t);
      if(d.bpm){
        bs=60/d.bpm; k=Math.floor((t-d.off)/bs); idx=((k%4)+4)%4;
        if(idx!==d.lastBeat){ d.lastBeat=idx; var bi=$('dBeats'+i).children, q; for(q=0;q<4;q++) bi[q].className=(q===idx&&!d.a.paused)? 'on'+(q===0?' bar':'') : ''; }
      }
      $('dLev'+i).style.width=Math.min(100,Math.round(levOf(d.an,d.buf)*140))+'%';
    }
    if(now-lastDraw>33){
      lastDraw=now;
      for(i=0;i<2;i++){ d=decks[i]; drawWave(d); drawOv(d); drawPlat(d); }
    }
    if(vzDj) vzDj.draw(an,true,S,now);
  }

  // ===== интерфейс =====
  function sl(label,id,min,max,step,val){
    return '<div class="sl"><span>'+label+'</span><input type="range" id="'+id+'" min="'+min+'" max="'+max+'" step="'+step+'" value="'+val+'"><span class="v" id="'+id.replace(/^(d[A-Za-z]+)(\d)$/,'$1v$2')+'"></span></div>';
  }
  function deckHtml(i){
    var L=i?'B':'A', h=[], k;
    h.push('<div class="dHead"><span class="dBadge">'+L+'</span><div class="dTitle" id="dT'+i+'">— пусто —</div><button class="sm" id="dLoad'+i+'">⏏ Трек</button></div>');
    h.push('<div class="dInfo"><span class="bpm" id="dBpm'+i+'">--.-</span><span class="mut">BPM</span><span class="beats" id="dBeats'+i+'"><i></i><i></i><i></i><i></i></span><span class="sp"></span><span id="dTime'+i+'">0:00</span><span class="mut" id="dRem'+i+'">-0:00</span></div>');
    h.push('<canvas class="wave" id="dW'+i+'"></canvas><canvas class="ov" id="dO'+i+'"></canvas>');
    h.push('<div class="dMain"><canvas class="plat" id="dP'+i+'" width="208" height="208"></canvas><div class="dBtns">'
      +'<div class="r"><button class="big" id="dCue'+i+'">CUE</button><button class="big pl" id="dPlay'+i+'">▶</button></div>'
      +'<div class="r"><button id="dSync'+i+'">SYNC</button><button id="dBrake'+i+'">BRAKE</button><button id="dKey'+i+'" class="on">KEY</button></div>'
      +'<div class="lev"><div id="dLev'+i+'"></div></div></div></div>');
    h.push('<div class="pitch"><button class="sm" id="dPm'+i+'">−</button><input type="range" id="dPitch'+i+'" min="-1000" max="1000" value="0"><button class="sm" id="dPp'+i+'">+</button><span class="v" id="dPv'+i+'">0.0%</span><button class="sm" id="dPr'+i+'">0</button></div>');
    h.push('<div class="tabs"><button class="sm on" data-t="mix">МИКС</button><button class="sm" data-t="loop">ПЕТЛИ</button><button class="sm" data-t="cue">CUE</button><button class="sm" data-t="grid">СЕТКА</button></div>');
    h.push('<div class="tab" data-tab="mix">'
      +sl('Громкость','dVol'+i,0,1,0.01,0.9)+sl('Усиление','dTrim'+i,-12,12,1,0)
      +sl('Басы','dLo'+i,-24,6,1,0)+sl('Середина','dMi'+i,-24,6,1,0)+sl('Высокие','dHi'+i,-24,6,1,0)
      +sl('Фильтр','dFil'+i,-1,1,0.01,0)
      +'<div class="r"><button class="sm" id="dLoK'+i+'">KILL ▼</button><button class="sm" id="dMiK'+i+'">KILL ●</button><button class="sm" id="dHiK'+i+'">KILL ▲</button><button class="sm" id="dEqR'+i+'">⟲ сброс</button></div></div>');
    h.push('<div class="tab" data-tab="loop" hidden><div class="r"><button class="sm" id="dLIn'+i+'">IN</button><button class="sm" id="dLOut'+i+'">OUT</button><button class="sm" id="dLExit'+i+'">EXIT / RELOOP</button></div>'
      +'<div class="mut">Авто-петля (доли)</div><div class="r" id="dAL'+i+'"></div>'
      +'<div class="mut">Ролл (держи)</div><div class="r" id="dRL'+i+'"></div></div>');
    h.push('<div class="tab" data-tab="cue" hidden><div class="r" id="dHC'+i+'"></div><div class="r"><button class="sm" id="dCueDel'+i+'">🗑 Удалять метки</button><button class="sm" id="dCueSet'+i+'">CUE = здесь</button></div></div>');
    h.push('<div class="tab" data-tab="grid" hidden><div class="r"><button class="sm" id="dBm'+i+'">BPM −0.1</button><button class="sm" id="dBp'+i+'">BPM +0.1</button><button class="sm" id="dBh'+i+'">÷2</button><button class="sm" id="dBd'+i+'">×2</button></div>'
      +'<div class="r"><button class="sm" id="dTap'+i+'">TAP темп</button><button class="sm" id="dBeat1'+i+'">1-я доля = здесь</button></div>'
      +'<div class="r"><button class="sm" id="dOm'+i+'">◀ 10мс</button><button class="sm" id="dOp'+i+'">10мс ▶</button><button class="sm" id="dRe'+i+'">↻ пересчитать</button></div></div>');
    return h.join('');
  }
  function buildUI(){
    var root=document.createElement('section'); root.id='dj'; root.className='dj'; root.hidden=true;
    var h=[];
    h.push('<div class="djTop"><button class="sm" id="djClose">✕</button><b>🎚 DJ</b><span class="sp"></span><span class="mut" id="djRecT"></span><button class="sm" id="djRec">⏺ REC</button><button class="sm" id="djAuto">AUTO</button></div>');
    h.push('<div class="djBody">');
    h.push('<div class="deck a" id="deck0">'+deckHtml(0)+'</div>');
    h.push('<div class="djMaster"><canvas id="djViz"></canvas>'
      +'<div class="xfRow"><b>A</b><input type="range" id="djXf" min="-100" max="100" value="0"><b>B</b></div>'
      +'<div class="r"><button class="sm" id="djXA">⟸ A</button><button class="sm" id="djXC">центр</button><button class="sm" id="djXB">B ⟹</button><span class="sp"></span>'
      +'<select id="djCurve"><option value="smooth">Плавный</option><option value="sharp">Резкий</option><option value="cut">Срез (скрэтч)</option></select></div>'
      +'<div class="sl"><span>Мастер</span><input type="range" id="djMv" min="0" max="1" step="0.01" value="0.85"><span class="v" id="djMvv"></span></div>'
      +'<div class="fxRow"><button id="fxE">ЭХО</button><button id="fxR">РЕВЕРБ</button><button id="fxF">ФЛЕНДЖЕР</button><button id="fxG">ТРАНС</button></div>'
      +'<div class="sl"><span>Сила FX</span><input type="range" id="djFx" min="0" max="1" step="0.01" value="0.5"><span class="v" id="djFxv"></span></div>'
      +'<div class="r wrap"><button class="sm" id="djLatch">ПО НАЖАТИЮ</button>'
      +'<select id="djEcho"><option value="0.5">эхо 1/8</option><option value="0.75">эхо 3/16</option><option value="1">эхо 1/4</option><option value="2">эхо 1/2</option></select>'
      +'<select id="djRange"><option value="8">питч ±8%</option><option value="16">питч ±16%</option><option value="50">питч ±50%</option></select>'
      +'<select id="djAdLen"><option value="8">AUTO 8 с</option><option value="16">AUTO 16 с</option><option value="32">AUTO 32 с</option></select>'
      +'<button class="sm" id="djZm">🔍−</button><button class="sm" id="djZp">🔍+</button></div></div>');
    h.push('<div class="deck b" id="deck1">'+deckHtml(1)+'</div>');
    h.push('<div class="djSampler"><div class="mut">Сэмплер</div><div class="pads" id="djPads"></div><div class="sl"><span>Громкость</span><input type="range" id="djPadV" min="0" max="1" step="0.01" value="0.8"><span class="v" id="djPadVv"></span></div></div>');
    h.push('</div><div class="djPick" id="djPick" hidden><div class="pickBox"><div class="r"><b id="djPickT">Выбери трек</b><span class="sp"></span><button class="sm" id="djPickX">✕</button></div><input type="search" id="djPickQ" placeholder="Поиск"><ul id="djPickL"></ul></div></div>');
    root.innerHTML=h.join('');
    document.body.appendChild(root);
  }
  function bindDeck(d){
    var i=d.i, k;
    d.col=i? colB() : colA();
    $('dLoad'+i).onclick=function(){ openPick(i); };
    $('dPlay'+i).onclick=function(){ playPause(d); };
    press($('dCue'+i),function(){ cueDown(d); },function(){ cueUp(d); });
    $('dSync'+i).onclick=function(){ syncDeck(d); };
    $('dBrake'+i).onclick=function(){ brake(d); };
    $('dKey'+i).onclick=function(){ d.key=!d.key; setRate(d); refreshInfo(d); };
    $('dPitch'+i).oninput=function(){ d.pitch=parseFloat(this.value)/1000*D.range; setPitchPct(d,d.pitch); };
    $('dPm'+i).onclick=function(){ setPitchPct(d,d.pitch-0.1); };
    $('dPp'+i).onclick=function(){ setPitchPct(d,d.pitch+0.1); };
    $('dPr'+i).onclick=function(){ setPitchPct(d,0); };
    var tb=$('deck'+i).querySelectorAll('.tabs button');
    for(k=0;k<tb.length;k++) tb[k].onclick=function(){
      var t=this.getAttribute('data-t'), all=$('deck'+i).querySelectorAll('.tab'), q;
      for(q=0;q<all.length;q++) all[q].hidden=(all[q].getAttribute('data-tab')!==t);
      var bs=$('deck'+i).querySelectorAll('.tabs button'); for(q=0;q<bs.length;q++) bs[q].classList.toggle('on',bs[q]===this);
    };
    // микс
    var ids=['dVol','dTrim','dLo','dMi','dHi','dFil'];
    for(k=0;k<ids.length;k++) $(ids[k]+i).oninput=function(){ applyVol(d); applyEq(d); applyFilter(d); };
    $('dLoK'+i).onclick=function(){ d.kill.lo=!d.kill.lo; applyEq(d); };
    $('dMiK'+i).onclick=function(){ d.kill.mi=!d.kill.mi; applyEq(d); };
    $('dHiK'+i).onclick=function(){ d.kill.hi=!d.kill.hi; applyEq(d); };
    $('dEqR'+i).onclick=function(){ $('dLo'+i).value=0; $('dMi'+i).value=0; $('dHi'+i).value=0; $('dFil'+i).value=0; d.kill.lo=d.kill.mi=d.kill.hi=false; applyEq(d); applyFilter(d); };
    // петли
    $('dLIn'+i).onclick=function(){ d.loop.a=d.a.currentTime; d.loop.on=false; d.loop.n=0; if(d.loop.b<=d.loop.a) d.loop.b=0; };
    $('dLOut'+i).onclick=function(){ var b=d.a.currentTime; if(b-d.loop.a<0.05) return; d.loop.b=b; d.loop.on=true; d.loop.n=0; };
    $('dLExit'+i).onclick=function(){ if(d.loop.on) d.loop.on=false; else if(d.loop.b>d.loop.a){ d.loop.on=true; d.a.currentTime=d.loop.a; } };
    var al=[0.25,0.5,1,2,4,8,16], box=$('dAL'+i), rl=[0.25,0.5,1], rbox=$('dRL'+i), bt;
    for(k=0;k<al.length;k++){ bt=document.createElement('button'); bt.className='sm'; bt.textContent=al[k]<1? ('1/'+Math.round(1/al[k])) : String(al[k]); (function(n){ bt.onclick=function(){ beatLoop(d,n); }; })(al[k]); box.appendChild(bt); }
    for(k=0;k<rl.length;k++){ bt=document.createElement('button'); bt.className='sm'; bt.textContent=rl[k]<1? ('1/'+Math.round(1/rl[k])) : String(rl[k]); (function(n,b){ press(b,function(){ rollDown(d,n); },function(){ rollUp(d); }); })(rl[k],bt); rbox.appendChild(bt); }
    // хот-кью
    var hc=$('dHC'+i);
    for(k=0;k<4;k++){ bt=document.createElement('button'); bt.id='dHc'+i+'_'+k; bt.className='hc c'+k; (function(n){ bt.onclick=function(){ cuePad(d,n); }; })(k); hc.appendChild(bt); }
    $('dCueDel'+i).onclick=function(){ d.delCue=!d.delCue; this.classList.toggle('on',d.delCue); };
    $('dCueSet'+i).onclick=function(){ d.cue=d.a.currentTime; };
    // сетка
    $('dBm'+i).onclick=function(){ d.bpm=Math.max(40,Math.round((d.bpm-0.1)*100)/100); refreshInfo(d); saveUser(d); };
    $('dBp'+i).onclick=function(){ d.bpm=Math.min(240,Math.round((d.bpm+0.1)*100)/100); refreshInfo(d); saveUser(d); };
    $('dBh'+i).onclick=function(){ d.bpm=Math.round(d.bpm/2*100)/100; refreshInfo(d); saveUser(d); };
    $('dBd'+i).onclick=function(){ d.bpm=Math.round(d.bpm*2*100)/100; refreshInfo(d); saveUser(d); };
    $('dTap'+i).onclick=function(){ tapTempo(d); };
    $('dBeat1'+i).onclick=function(){ if(!d.bpm) return; var B=60/d.bpm; d.off=d.a.currentTime%B; saveUser(d); };
    $('dOm'+i).onclick=function(){ if(!d.bpm) return; var B=60/d.bpm; d.off=(d.off-0.01+B)%B; saveUser(d); };
    $('dOp'+i).onclick=function(){ if(!d.bpm) return; var B=60/d.bpm; d.off=(d.off+0.01)%B; saveUser(d); };
    $('dRe'+i).onclick=function(){
      if(!d.track) return; var t=d.track; LP.metaPut('an:'+t.id,null); LP.metaPut('dj:'+t.id,null); LP.toast('Пересчитываю…'); var was=!d.a.paused, pos=d.a.currentTime; loadDeck(i,t); waitReady(d,function(){ d.a.currentTime=pos; if(was) playPause(d); });
    };
    // обзор: тап = перемотка
    var ov=$('dO'+i);
    function ovSeek(e){ var t=(e.touches&&e.touches[0])? e.touches[0] : ((e.changedTouches&&e.changedTouches[0])? e.changedTouches[0] : e), r=ov.getBoundingClientRect(); if(d.dur) d.a.currentTime=clamp((t.clientX-r.left)/r.width,0,1)*d.dur; }
    ov.addEventListener('click',ovSeek,false);
    bindJog(d);
    applyVol(d); applyEq(d); applyFilter(d); setPitchPct(d,0); drawCuePads(d); updPlay(d);
    d.xfv=1;
  }
  function bindMaster(){
    $('djClose').onclick=close;
    $('djRec').onclick=recToggle;
    $('djAuto').onclick=function(){
      D.auto=!D.auto; this.classList.toggle('on',D.auto);
      if(D.auto) autoStart(); else autoStop();
      LP.toast(D.auto? 'AutoDJ включён' : 'AutoDJ выключен');
    };
    $('djXf').oninput=function(){ D.xfPos=parseFloat(this.value)/100; applyXf(); };
    $('djXA').onclick=function(){ D.xfPos=-1; applyXf(); };
    $('djXC').onclick=function(){ D.xfPos=0; applyXf(); };
    $('djXB').onclick=function(){ D.xfPos=1; applyXf(); };
    $('djCurve').value=D.xf; $('djCurve').onchange=function(){ D.xf=this.value; LP.save(); applyXf(); };
    $('djMv').value=D.mv; $('djMvv').textContent=Math.round(D.mv*100);
    $('djMv').oninput=function(){ D.mv=parseFloat(this.value); masterG.gain.value=D.mv; $('djMvv').textContent=Math.round(D.mv*100); LP.save(); };
    $('djFx').value=D.fx; $('djFxv').textContent=Math.round(D.fx*100);
    $('djFx').oninput=function(){ D.fx=parseFloat(this.value); $('djFxv').textContent=Math.round(D.fx*100); var n; for(n in fxState) if(fxState[n]) fxSet(n,true); LP.save(); };
    $('djLatch').textContent=D.latch? 'ФИКСАЦИЯ' : 'ПО НАЖАТИЮ';
    $('djLatch').onclick=function(){ D.latch=!D.latch; this.textContent=D.latch? 'ФИКСАЦИЯ' : 'ПО НАЖАТИЮ'; var n; for(n in fxState) if(fxState[n]) fxSet(n,false); LP.save(); };
    $('djEcho').value=String(D.echo); $('djEcho').onchange=function(){ D.echo=parseFloat(this.value); LP.save(); };
    $('djRange').value=String(D.range);
    $('djRange').onchange=function(){ D.range=parseFloat(this.value); LP.save(); setPitchPct(decks[0],decks[0].pitch); setPitchPct(decks[1],decks[1].pitch); };
    $('djAdLen').value=String(D.adLen); $('djAdLen').onchange=function(){ D.adLen=parseFloat(this.value); LP.save(); };
    $('djZm').onclick=function(){ D.zoom=Math.min(24,D.zoom*2); LP.save(); };
    $('djZp').onclick=function(){ D.zoom=Math.max(1.5,D.zoom/2); LP.save(); };
    $('djPadV').value=D.pad; $('djPadVv').textContent=Math.round(D.pad*100);
    $('djPadV').oninput=function(){ D.pad=parseFloat(this.value); padG.gain.value=D.pad; $('djPadVv').textContent=Math.round(D.pad*100); LP.save(); };
    var pb=$('djPads'), k, b;
    for(k=0;k<PADS.length;k++){ b=document.createElement('button'); b.className='pad p'+k; b.textContent=PADS[k]; (function(n,el){ press(el,function(){ playPad(n); }); })(k,b); pb.appendChild(b); }
    bindFx();
    $('djPickX').onclick=function(){ $('djPick').hidden=true; };
    $('djPickQ').oninput=fillPick;
  }

  // ===== выбор трека =====
  function openPick(i){
    pickFor=i; $('djPickT').textContent='Загрузить в деку '+(i?'B':'A'); $('djPickQ').value=''; fillPick(); $('djPick').hidden=false;
  }
  function fillPick(){
    var ul=$('djPickL'), q=$('djPickQ').value.toLowerCase(), tr=LP.tracks(), n=0;
    ul.innerHTML='';
    tr.forEach(function(t){
      if(q&&t.title.toLowerCase().indexOf(q)===-1) return; n++;
      var li=document.createElement('li'); li.textContent=t.title;
      li.onclick=function(){ $('djPick').hidden=true; loadDeck(pickFor,t); };
      ul.appendChild(li);
    });
    if(!n){ var e=document.createElement('li'); e.className='empty'; e.textContent=tr.length? 'Ничего не найдено' : 'В библиотеке нет треков. Добавь их в основном плеере.'; ul.appendChild(e); }
  }

  // ===== открыть / закрыть =====
  var uiBuilt=false;
  function open(){
    if(!(window.AudioContext||window.webkitAudioContext)){ LP.toast('В этом приложении нет Web Audio, DJ-режим недоступен',4000); return; }
    LP.pauseMain();
    if(!uiBuilt){
      buildUI();
      try{ buildGraph(); }catch(e){ LP.toast('Не удалось запустить DJ-движок: '+(e.message||e),5000); $('dj').parentNode.removeChild($('dj')); return; }
      bindMaster(); bindDeck(decks[0]); bindDeck(decks[1]); applyXf();
      if(window.LPViz) vzDj=LPViz.create($('djViz'));
      uiBuilt=true;
      window.addEventListener('resize',function(){ if(isOpen) resizeAll(); });
    }
    decks[0].col=colA(); decks[1].col=colB();
    $('dj').hidden=false; isOpen=true; resumeCtx();
    resizeAll(); drawCuePads(decks[0]); drawCuePads(decks[1]);
    requestAnimationFrame(tick);
  }
  function close(){
    if(!uiBuilt) return;
    if(rec){ try{ rec.stop(); }catch(e){} }
    D.auto=false; autoStop(); $('djAuto').classList.remove('on');
    var n; for(n in fxState) if(fxState[n]) fxSet(n,false);
    decks[0].a.pause(); decks[1].a.pause();
    isOpen=false; $('dj').hidden=true; LP.save();
  }
  window.LPDJ={ open:open, close:close, decks:function(){ return decks; } };
})();
