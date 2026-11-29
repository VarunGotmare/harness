/**
 * The voice popup's page: a glowing pill at the bottom-right corner with the words and where they
 * are going floating above it. It only draws what the main renderer sends and reports keys.
 */
export function voicePopupHtml() {
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>${CSS}</style></head>
<body>
<div id="root">
  <div id="menu" class="card hidden" data-hit></div>
  <div id="bubble" class="card hidden" data-hit>
    <div id="words"><span id="committed"></span><span id="tentative"></span></div>
    <textarea id="editor" class="hidden" rows="1" spellcheck="false"></textarea>
    <div id="route">
      <span id="dest" class="chip"></span>
      <span id="agent" class="chip hidden"></span>
      <span class="hint"><kbd>Tab</kbd> change</span>
    </div>
  </div>
  <div id="result" class="card hidden" data-hit></div>
  <div id="pill" data-hit>
    <button id="cancel" title="Cancel (Esc)">&#x2715;</button>
    <span id="dot"></span>
    <canvas id="glow" width="380" height="72"></canvas>
    <span id="timer">0:00</span>
    <button id="send" title="Send (Enter)">&#x2713;</button>
  </div>
</div>
<script>${SCRIPT}</script>
</body></html>`;
}

const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
html,body{background:transparent;overflow:hidden;height:100%;font-family:Inter,-apple-system,"Segoe UI",system-ui,sans-serif;color:#e7e7ea;-webkit-user-select:none;user-select:none}
#root{position:absolute;right:8px;bottom:8px;display:flex;flex-direction:column;align-items:flex-end;gap:10px;width:440px}
.hidden{display:none!important}
.card{width:380px;padding:12px 14px;border-radius:14px;background:rgba(18,19,25,.94);border:1px solid #2a2d38;box-shadow:0 18px 50px rgba(0,0,0,.45)}
#words{font-size:14px;line-height:1.45;color:#d4d6de;max-height:140px;overflow:hidden;word-wrap:break-word}
#words:empty::before,#words.empty::before{content:attr(data-placeholder);color:#7d8392}
#tentative{color:#7d8392}
#editor{width:100%;resize:none;background:transparent;border:0;outline:0;color:#eceef3;font:inherit;font-size:14px;line-height:1.45;max-height:140px;-webkit-user-select:text;user-select:text}
#route{display:flex;align-items:center;gap:6px;margin-top:10px}
.chip{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 9px;border-radius:7px;font-size:12.5px;font-weight:500;white-space:nowrap;max-width:200px;overflow:hidden;text-overflow:ellipsis}
.k-new-chat{background:#1d1f27;color:#b9bdc8}
.k-space{background:rgba(244,114,182,.13);color:#f9a8d4}
.k-project{background:rgba(251,191,36,.12);color:#fcd34d}
.k-chat{background:rgba(167,139,250,.14);color:#c4b5fd}
.k-agent{background:rgba(34,211,238,.12);color:#67e8f9}
.hint{margin-left:auto;font-size:11.5px;color:#6b7180}
kbd{display:inline-flex;align-items:center;justify-content:center;height:18px;padding:0 5px;border-radius:5px;background:#252833;border:1px solid #333744;font:inherit;font-size:10.5px;color:#b9bdc8}
#menu{padding:6px}
.item{display:flex;align-items:center;gap:9px;padding:7px 8px;border-radius:8px;font-size:13px;cursor:default}
.item.on{background:#1f2230}
.item .ic{width:8px;height:8px;border-radius:2px;flex:none}
.item .ic.k-new-chat{background:#9aa0ad}.item .ic.k-space{background:#f472b6}.item .ic.k-project{background:#fbbf24}.item .ic.k-chat{background:#a78bfa}.item .ic.k-agent{background:#22d3ee}
.item .detail{margin-left:auto;font-size:11.5px;color:#7d8392}
#result{display:flex;align-items:center;gap:8px;font-size:13px;width:auto;max-width:380px;padding:9px 14px;border-radius:20px;cursor:pointer}
#result .ok{color:#4ade80}
#result .open{color:#7d8392}
#pill{display:flex;align-items:center;gap:10px;height:52px;padding:0 8px 0 10px;border-radius:26px;background:#121319;border:1px solid #2a2d38;box-shadow:0 18px 50px rgba(0,0,0,.55),0 0 40px rgba(167,139,250,.12)}
#pill button{border:0;cursor:pointer;display:flex;align-items:center;justify-content:center}
#cancel{width:26px;height:26px;border-radius:50%;background:transparent;color:#7d8392;font-size:12px}
#cancel:hover{background:#1d1f27;color:#e7e7ea}
#send{width:36px;height:36px;border-radius:50%;background:#7aa7ff;color:#0b0c10;font-weight:800;font-size:15px}
#send:disabled{background:#2a2d38;color:#6b7180;cursor:default}
#dot{width:8px;height:8px;border-radius:50%;background:#f43f5e;box-shadow:0 0 10px #f43f5e;flex:none}
#dot.busy{background:transparent;box-shadow:none;width:12px;height:12px;border:2px solid #3a3e4a;border-top-color:#a78bfa;animation:spin .8s linear infinite}
#dot.done{background:#4ade80;box-shadow:0 0 10px #4ade80}
#dot.error{background:#fbbf24;box-shadow:0 0 10px #fbbf24}
#glow{width:190px;height:36px;margin:0 auto}
#timer{font-size:13px;color:#7d8392;font-variant-numeric:tabular-nums;min-width:30px}
@keyframes spin{to{transform:rotate(360deg)}}
`;

const SCRIPT = `
const api = window.vznVoicePopup;
const $ = (id) => document.getElementById(id);
let state = null;
let editing = false;
let lastLevels = [];
const COLS = 32, ROWS = 7, MID = 3;

function hex(h){return [1,3,5].map(i=>parseInt(h.slice(i,i+2),16))}
function grad(cols,t){
  if(!cols.length) return 'rgb(167,139,250)';
  t=Math.max(0,Math.min(.999,t));const s=t*(cols.length-1),i=Math.floor(s),f=s-i;
  const a=hex(cols[i]),b=hex(cols[i+1]||cols[i]);
  return 'rgb('+a.map((v,k)=>Math.round(v+(b[k]-v)*f)).join(',')+')';
}
function draw(levels){
  const c=$('glow'),x=c.getContext('2d');
  x.clearRect(0,0,c.width,c.height);
  const cols=(state&&state.glowColors&&state.glowColors.length)?state.glowColors:['#22d3ee','#a78bfa','#fb923c','#f472b6'];
  const cell=c.width/COLS,dot=cell*.66,rowH=c.height/ROWS;
  for(let i=0;i<COLS;i++){
    const t=i/(COLS-1);
    const v=levels.length?levels[Math.floor(t*(levels.length-1))]||0:0;
    // Rows light outward from the middle row, so the glow is centred in the pill.
    const reach=Math.round(Math.min(1,v)*MID);
    for(let r=0;r<ROWS;r++){
      const y=r*rowH+(rowH-dot)/2,px=i*cell+(cell-dot)/2,d=Math.abs(r-MID);
      x.fillStyle=grad(cols,t);
      if(reach>0&&d<=reach){x.shadowColor=x.fillStyle;x.shadowBlur=10;x.globalAlpha=.95-(d/MID)*.5}
      else{x.shadowBlur=0;x.globalAlpha=d===0?.22:.07}
      x.fillRect(px,y,dot,dot);
    }
  }
}
draw([]);

function clock(){
  if(!state||state.startedAt==null||state.phase!=='listening') return;
  const s=Math.max(0,Math.floor((Date.now()-state.startedAt)/1000));
  $('timer').textContent=Math.floor(s/60)+':'+String(s%60).padStart(2,'0');
}
setInterval(clock,500);

function render(next){
  state=next;
  const busy=next.phase==='preparing'||next.phase==='transcribing'||next.phase==='sending';
  $('dot').className=busy?'busy':next.phase==='sent'?'done':next.phase==='error'?'error':'';
  $('send').disabled=busy||next.phase==='sent'||!(next.committed+next.tentative).trim();
  if(next.phase!=='listening'){ if(next.startedAt==null) $('timer').textContent=''; }
  clock();
  const showBubble=next.phase!=='sent'&&next.phase!=='error';
  $('bubble').classList.toggle('hidden',!showBubble);
  if(!editing){
    $('committed').textContent=next.committed;
    $('tentative').textContent=next.tentative?((next.committed?' ':'')+next.tentative):'';
    const empty=!(next.committed+next.tentative).trim();
    $('words').classList.toggle('empty',empty);
    $('words').dataset.placeholder=next.phase==='preparing'?'Getting the mic ready\\u2026':'Listening\\u2026 or start typing';
  }
  const d=$('dest');
  d.className='chip k-'+next.destination.kind;
  d.textContent=next.destination.label;
  const a=$('agent');
  a.classList.toggle('hidden',!next.agent);
  if(next.agent){a.textContent=next.agent.label;a.style.color=next.agent.color;}
  const r=$('result');
  r.classList.toggle('hidden',!(next.message&&!showBubble));
  r.innerHTML='';
  if(next.message){
    const mark=document.createElement('span');mark.className=next.phase==='error'?'':'ok';mark.textContent=next.phase==='error'?'!':'\\u25CF';
    const text=document.createElement('span');text.textContent=next.message;
    r.append(mark,text);
    if(next.phase==='sent'){const o=document.createElement('span');o.className='open';o.textContent='\\u00B7 open \\u2197';r.append(o);}
  }
  const m=$('menu');
  m.classList.toggle('hidden',!next.menu.open);
  m.innerHTML='';
  next.menu.items.forEach((item,i)=>{
    const row=document.createElement('div');row.className='item'+(i===next.menu.index?' on':'');
    const ic=document.createElement('span');ic.className='ic k-'+item.kind;
    const label=document.createElement('span');label.textContent=item.label;
    const detail=document.createElement('span');detail.className='detail';detail.textContent=item.detail;
    row.append(ic,label,detail);
    row.addEventListener('mousedown',(e)=>{e.preventDefault();api.act({type:'pick',index:i})});
    m.append(row);
  });
}

function startEditing(seed){
  if(editing) return;
  editing=true;
  const ed=$('editor');
  ed.value=((state?state.committed+(state.tentative?' '+state.tentative:''):'')+(seed||'')).replace(/^\\s+/,'');
  $('words').classList.add('hidden');ed.classList.remove('hidden');
  ed.focus();ed.setSelectionRange(ed.value.length,ed.value.length);
  autosize();
  api.act({type:'input',text:ed.value});
}
function autosize(){const ed=$('editor');ed.style.height='auto';ed.style.height=Math.min(140,ed.scrollHeight)+'px'}
$('editor').addEventListener('input',()=>{autosize();api.act({type:'input',text:$('editor').value})});
$('bubble').addEventListener('mousedown',(e)=>{if(!editing&&e.target.closest('#words')){e.preventDefault();startEditing('')}});
$('send').addEventListener('click',()=>api.act({type:'submit'}));
$('cancel').addEventListener('click',()=>api.act({type:'cancel'}));
$('result').addEventListener('click',()=>api.act({type:'open-result'}));
$('dest').addEventListener('mousedown',(e)=>{e.preventDefault();api.act({type:'menu',move:0})});

document.addEventListener('keydown',(e)=>{
  const menuOpen=state&&state.menu.open;
  if(e.key==='Tab'){e.preventDefault();api.act({type:'menu',move:e.shiftKey?-1:1});return}
  if(menuOpen&&(e.key==='ArrowDown'||e.key==='ArrowUp')){e.preventDefault();api.act({type:'menu',move:e.key==='ArrowDown'?1:-1});return}
  if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();api.act(menuOpen?{type:'pick',index:state.menu.index}:{type:'submit'});return}
  if(e.key==='Escape'){e.preventDefault();api.act(menuOpen?{type:'menu',move:0}:{type:'cancel'});return}
  if(!editing&&e.key.length===1&&!e.metaKey&&!e.ctrlKey&&!e.altKey){e.preventDefault();startEditing(e.key)}
});

// The window is bigger than what it draws; only the cards and pill take the mouse.
let inside=false;
document.addEventListener('mousemove',(e)=>{
  const now=Boolean(e.target&&e.target.closest&&e.target.closest('[data-hit]'));
  if(now!==inside){inside=now;api.act({type:'mouse',inside})}
});

api.onState((next)=>{
  if(next&&next.phase==='listening'&&state&&state.phase!=='listening'&&!next.committed&&!next.tentative){editing=false;$('editor').classList.add('hidden');$('words').classList.remove('hidden')}
  if(next&&(next.phase==='sent'||next.phase==='error')){editing=false;$('editor').classList.add('hidden');$('words').classList.remove('hidden')}
  render(next);
  if(next.phase!=='listening'&&next.phase!=='preparing') draw([]);
});
api.onLevels((levels)=>{lastLevels=levels;draw(levels)});
`;
