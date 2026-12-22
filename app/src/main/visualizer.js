/* Визуализатор для «Локального плеера». Чистый ES5.
   Использование: var v = LPViz.create(canvas); v.resize(); v.draw(analyser, isPlaying, settings, timestamp); */
(function(){
  function hex(h){
    if(!/^#[0-9a-f]{6}$/i.test(h||'')) h='#1db954';
    return [parseInt(h.substr(1,2),16),parseInt(h.substr(3,2),16),parseInt(h.substr(5,2),16)];
  }
  function rgbStr(c){ return 'rgb('+c[0]+','+c[1]+','+c[2]+')'; }
  function lerp(a,b,t){ return Math.round(a+(b-a)*t); }
  function mix(c1,c2,t){ return 'rgb('+lerp(c1[0],c2[0],t)+','+lerp(c1[1],c2[1],t)+','+lerp(c1[2],c2[2],t)+')'; }
  function bar(x,px,py,pw,ph,r){
    if(r<=0.5||ph<2*r||pw<2*r){ x.fillRect(px,py,pw,ph); return; }
    x.beginPath(); x.moveTo(px+r,py);
    x.arcTo(px+pw,py,px+pw,py+ph,r); x.arcTo(px+pw,py+ph,px,py+ph,r);
    x.arcTo(px,py+ph,px,py,r); x.arcTo(px,py,px+pw,py,r);
    x.closePath(); x.fill();
  }

  function Viz(canvas){
    this.c=canvas; this.x=canvas.getContext('2d');
    this.sm=[]; this.pk=[]; this.w=0; this.h=0; this.last=0; this.bass=0; this.avg=0;
    this.fd=null; this.td=null;
  }
  Viz.prototype.resize=function(){
    var c=this.c, d=Math.min(2,window.devicePixelRatio||1), w=c.clientWidth||300, h=c.clientHeight||60;
    c.width=Math.round(w*d); c.height=Math.round(h*d);
    this.x.setTransform(d,0,0,d,0,0); this.w=w; this.h=h;
  };
  Viz.prototype.color=function(i,n,v){
    switch(this.cm){
      case 'rainbow': return 'hsl('+Math.round(i/n*300)+',80%,55%)';
      case 'gradient': return mix(this.c1,this.c2,i/Math.max(1,n-1));
      case 'level': return mix(this.c1,this.c2,Math.min(1,v));
      default: return this.s0;
    }
  };
  Viz.prototype.grad=function(){
    var x=this.x, w=this.w, g, i;
    if(this.cm==='rainbow'){ g=x.createLinearGradient(0,0,w,0); for(i=0;i<=6;i++) g.addColorStop(i/6,'hsl('+(i*50)+',80%,55%)'); return g; }
    if(this.cm==='gradient'){ g=x.createLinearGradient(0,0,w,0); g.addColorStop(0,rgbStr(this.c1)); g.addColorStop(1,rgbStr(this.c2)); return g; }
    if(this.cm==='level') return mix(this.c1,this.c2,Math.min(1,this.avg*1.6));
    return this.s0;
  };

  Viz.prototype.draw=function(an,playing,S,now){
    var x=this.x, w=this.w, h=this.h, i, k, v;
    if(!w||!h) return;
    now=now||Date.now();
    if(now-this.last<1000/(S.vizFps||60)-4) return;
    this.last=now;
    var n=S.vizN||48, style=S.vizStyle||'bars';
    this.cm=S.vizColor||'accent'; this.c1=hex(S.accent); this.c2=hex(S.vizColor2||'#ff4fa3'); this.s0=rgbStr(this.c1);
    x.clearRect(0,0,w,h);

    // ----- данные -----
    var fd=null, td=null;
    if(an && playing){
      if(!this.fd||this.fd.length!==an.frequencyBinCount) this.fd=new Uint8Array(an.frequencyBinCount);
      an.getByteFrequencyData(this.fd); fd=this.fd;
      if(style==='wave'){
        if(!this.td||this.td.length!==an.fftSize) this.td=new Uint8Array(an.fftSize);
        an.getByteTimeDomainData(this.td); td=this.td;
      }
    }
    var bins=fd? fd.length : 128, use=0.8, gain=S.vizGain||1, rel=1-(S.vizSmooth||0), lg=S.vizLog!==false, sum=0, sm=this.sm, pk=this.pk;
    for(i=0;i<n;i++){
      var a0, a1;
      if(lg){ a0=Math.floor(Math.pow(i/n,1.7)*bins*use); a1=Math.floor(Math.pow((i+1)/n,1.7)*bins*use); }
      else { a0=Math.floor(i/n*bins*use); a1=Math.floor((i+1)/n*bins*use); }
      if(a1<=a0) a1=a0+1;
      var m=0;
      if(fd){ for(k=a0;k<a1&&k<bins;k++) if(fd[k]>m) m=fd[k]; }
      v=fd? Math.min(1,(m/255)*gain*(lg? 1+i/n*0.8 : 1)) : 0.03;
      var prev=sm[i]||0;
      sm[i]= v>prev? v : prev+(v-prev)*rel;
      pk[i]=Math.max(sm[i],(pk[i]||0)-0.014);
      sum+=sm[i];
    }
    this.avg=sum/n;
    var bs=0; for(i=0;i<4&&i<n;i++) bs+=sm[i]; this.bass=bs/Math.min(4,n);

    // ----- пульс фона -----
    if(S.vizPulse){
      x.fillStyle='rgba('+this.c1[0]+','+this.c1[1]+','+this.c1[2]+','+(Math.min(1,this.bass*1.2)*0.35).toFixed(3)+')';
      x.fillRect(0,0,w,h);
    }

    var bw=w/n, gap=Math.max(1,bw*0.18), r=(S.vizRound!==false)? Math.min(4,(bw-gap)/2) : 0, px, bh, y;

    if(style==='bars'||style==='mirror'){
      for(i=0;i<n;i++){
        x.fillStyle=this.color(i,n,sm[i]); px=i*bw+gap/2;
        if(style==='bars'){
          bh=Math.max(2,sm[i]*(h-2)); bar(x,px,h-bh,bw-gap,bh,r);
          if(S.vizPeaks){ y=h-Math.max(2,pk[i]*(h-2))-3; x.fillRect(px,Math.max(0,y),bw-gap,2); }
        } else {
          bh=Math.max(2,sm[i]*h); bar(x,px,(h-bh)/2,bw-gap,bh,r);
          if(S.vizPeaks){ var ph=Math.max(2,pk[i]*h); x.fillRect(px,Math.max(0,(h-ph)/2-3),bw-gap,2); x.fillRect(px,Math.min(h-2,(h+ph)/2+1),bw-gap,2); }
        }
      }
      return;
    }

    if(style==='line'||style==='area'){
      var pts=[]; for(i=0;i<n;i++) pts.push([i*(w/Math.max(1,n-1)), h-2-sm[i]*(h-4)]);
      x.beginPath(); x.moveTo(pts[0][0],pts[0][1]);
      for(i=1;i<n;i++){
        var mx=(pts[i-1][0]+pts[i][0])/2, my=(pts[i-1][1]+pts[i][1])/2;
        x.quadraticCurveTo(pts[i-1][0],pts[i-1][1],mx,my);
      }
      x.lineTo(pts[n-1][0],pts[n-1][1]);
      var g=this.grad();
      if(style==='area'){
        x.lineTo(w,h); x.lineTo(0,h); x.closePath();
        x.globalAlpha=0.35; x.fillStyle=g; x.fill(); x.globalAlpha=1;
        x.beginPath(); x.moveTo(pts[0][0],pts[0][1]);
        for(i=1;i<n;i++){ var mx2=(pts[i-1][0]+pts[i][0])/2, my2=(pts[i-1][1]+pts[i][1])/2; x.quadraticCurveTo(pts[i-1][0],pts[i-1][1],mx2,my2); }
        x.lineTo(pts[n-1][0],pts[n-1][1]);
      }
      x.lineWidth=2.5; x.lineJoin='round'; x.strokeStyle=g; x.stroke();
      return;
    }

    if(style==='wave'){
      x.beginPath(); x.lineWidth=2; x.lineJoin='round'; x.strokeStyle=this.grad();
      if(td){
        var step=Math.max(1,Math.floor(td.length/Math.max(2,w/2))), cnt=0;
        for(i=0;i<td.length;i+=step){
          var wy=h/2+((td[i]-128)/128)*(h/2-2)*Math.min(2.5,gain*1.4), wx=i/(td.length-1)*w;
          if(cnt++) x.lineTo(wx,wy); else x.moveTo(wx,wy);
        }
      } else { x.moveTo(0,h/2); x.lineTo(w,h/2); }
      x.stroke();
      return;
    }

    if(style==='circle'){
      var cx=w/2, cy=h/2, R=Math.min(w,h)/2, r0=R*0.35*(1+this.bass*0.15), maxL=R*0.6;
      x.lineCap='round'; x.lineWidth=Math.max(1.5,2*Math.PI*r0/n*0.6);
      for(i=0;i<n;i++){
        var val=sm[i<n/2? Math.min(n-1,i*2) : Math.min(n-1,(n-1-i)*2)];
        var ang=-Math.PI/2+i/n*2*Math.PI, len=2+val*maxL, cs=Math.cos(ang), sn=Math.sin(ang);
        x.strokeStyle=this.color(i,n,val);
        x.beginPath(); x.moveTo(cx+cs*r0,cy+sn*r0); x.lineTo(cx+cs*(r0+len),cy+sn*(r0+len)); x.stroke();
      }
      x.lineCap='butt';
      return;
    }

    if(style==='dots'){
      var rows=Math.max(4,Math.floor(h/10)), rh=h/rows, rad=Math.max(1,Math.min(bw-gap,rh)/2*0.85);
      for(i=0;i<n;i++){
        var lit=Math.round(sm[i]*rows); x.fillStyle=this.color(i,n,sm[i]);
        for(k=0;k<lit;k++){ x.beginPath(); x.arc(i*bw+bw/2,h-(k+0.5)*rh,rad,0,6.2832); x.fill(); }
        if(!lit){ x.beginPath(); x.arc(i*bw+bw/2,h-rh/2,rad*0.5,0,6.2832); x.fill(); }
      }
    }
  };

  window.LPViz={ create:function(c){ return new Viz(c); } };
})();
