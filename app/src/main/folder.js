/* Кнопка «Папка» для телефона. Подключается после app.js, сам app.js не меняется.
   На телефоне кнопка раньше сразу открывала обычный выбор файлов. Теперь она сначала пробует
   системный выбор ПАПКИ (input webkitdirectory). Если оболочка APK его не поддерживает, откроется
   обычный выбор файлов без фильтра: выдели все треки разом (нажми и удерживай → «Выбрать все»). */
(function(){
  var $=function(id){ return document.getElementById(id); };
  var fi=$('folder'), btn=$('folderBtn');
  if(!fi||!btn) return;
  var EXT=/\.(mp3|flac|wav|ogg|oga|m4a|aac|opus|weba)$/i;
  var origClick=btn.onclick, origChange=fi.onchange;
  var hasDirApi=!!window.showDirectoryPicker;

  function note(msg,ms){ var t=$('toast'); if(!t) return; t.textContent=msg; t.hidden=false; setTimeout(function(){ t.hidden=true; },ms||3500); }

  // Выбор папки на телефоне: отдельное поведение только там, где нет showDirectoryPicker
  btn.onclick=function(e){
    if(hasDirApi && origClick) return origClick.call(btn,e);
    try{ fi.setAttribute('webkitdirectory',''); fi.setAttribute('directory',''); fi.removeAttribute('accept'); }catch(err){}
    var shown=false;
    try{ shown=localStorage.getItem('lp_foldertip')==='1'; }catch(err2){}
    if(!shown){
      note('Если откроется выбор файлов, а не папки: нажми и удерживай трек → «Выбрать все»',6000);
      try{ localStorage.setItem('lp_foldertip','1'); }catch(err3){}
    }
    fi.click();
  };

  // Итог выбора: имя папки и сколько в ней аудио
  fi.onchange=function(e){
    var list=Array.prototype.slice.call(e.target.files||[]), audio=0, i, f, folder='';
    for(i=0;i<list.length;i++){
      f=list[i];
      if(EXT.test(f.name)||(f.type||'').indexOf('audio/')===0) audio++;
      if(!folder && f.webkitRelativePath) folder=f.webkitRelativePath.split('/')[0];
    }
    if(origChange) origChange.call(fi,e); else e.target.value='';
    setTimeout(function(){
      if(!list.length) note('Папку выбрать не удалось. Нажми «🎵 Файлы» и выдели все треки сразу',5000);
      else if(!audio) note('В выбранном нет аудиофайлов ('+list.length+' шт.)',4500);
      else if(folder) note('Папка «'+folder+'»: аудиофайлов '+audio+' из '+list.length,4500);
    },60);
  };
})();
