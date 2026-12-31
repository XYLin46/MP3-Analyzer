const $=id=>document.getElementById(id)
const ctx=new AudioContext()
const gain=ctx.createGain()
gain.connect(ctx.destination)
let track,source,started=0,offset=0,loop=false,muted=false,peaks=[],job=0,raf
const names='C C♯ D D♯ E F F♯ G G♯ A A♯ B'.split(' ')
const major=['C D E F G A B','D♭ E♭ F G♭ A♭ B♭ C','D E F♯ G A B C♯','E♭ F G A♭ B♭ C D','E F♯ G♯ A B C♯ D♯','F G A B♭ C D E','F♯ G♯ A♯ B C♯ D♯ E♯','G A B C D E F♯','A♭ B♭ C D♭ E♭ F G','A B C♯ D E F♯ G♯','B♭ C D E♭ F G A','B C♯ D♯ E F♯ G♯ A♯']
const profiles=[[6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88],[6.33,2.68,3.52,5.38,2.6,3.53,2.54,4.75,3.98,2.69,3.34,3.17]]
function scaleFor(k){
 const a=major[(k.root+(k.minor?3:0))%12].split(' ')
 return k.minor?a.slice(5).concat(a.slice(0,5)):a
}
function label(k){return scaleFor(k)[0]+(k.minor?' 小調':' 大調')}
function normalized(a){
 const mean=a.reduce((x,y)=>x+y,0)/12
 const norm=Math.sqrt(a.reduce((x,y)=>x+(y-mean)**2,0))||1
 return a.map(x=>(x-mean)/norm)
}
function rank(hist){
 const v=normalized(hist),r=[]
 for(let minor=0;minor<2;minor++){
  const profile=normalized(profiles[minor])
  for(let root=0;root<12;root++){
   const score=profile.reduce((s,x,i)=>s+x*v[(i+root)%12],0)
   r.push({root,minor,score})
  }
 }
 return r.sort((a,b)=>b.score-a.score)
}
// Radix-2 FFT，用實部和虛部計算每個頻率區間的強度。
function spectrum(re,im){
 const n=re.length
 for(let i=1,j=0;i<n;i++){
  let b=n>>1
  while(j&b){j^=b;b>>=1}
  j^=b
  if(i<j){const t=re[i];re[i]=re[j];re[j]=t}
 }
 for(let size=2;size<=n;size*=2){
  const a=Math.cos(2*Math.PI/size),b=-Math.sin(2*Math.PI/size)
  for(let i=0;i<n;i+=size){
   let x=1,y=0
   for(let j=i;j<i+size/2;j++){
    const k=j+size/2,t=x*re[k]-y*im[k],u=x*im[k]+y*re[k]
    re[k]=re[j]-t;im[k]=im[j]-u;re[j]+=t;im[j]+=u
    const z=x*a-y*b;y=x*b+y*a;x=z
   }
  }
 }
 for(let i=0;i<n/2;i++)re[i]=Math.hypot(re[i],im[i])
}
// 將整首歌曲的頻譜峰值合併到十二音名，只保留整體分布。
async function analyze(buf,id){
 const n=8192,hist=Array(12).fill(0),re=new Float64Array(n),im=new Float64Array(n)
 const win=Float64Array.from({length:n},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/n))
 const channels=Array.from({length:Math.min(2,buf.numberOfChannels)},(_,i)=>buf.getChannelData(i))
 const frames=Math.min(800,Math.max(1,Math.floor(buf.duration*10)))
 const hz=buf.sampleRate/n,lo=Math.max(2,Math.floor(60/hz)),hi=Math.min(n/2-2,Math.ceil(1800/hz))
 for(let f=0;f<frames;f++){
  if(f%30===0){
   if(id!==job)return
   $('status').textContent='分析音高分布中 '+Math.round(100*f/frames)+'%'
   await new Promise(r=>setTimeout(r,0))
  }
  const a=channels[f%channels.length],start=Math.floor((buf.length-n)*(f+.5)/frames)
  im.fill(0)
  for(let i=0;i<n;i++)re[i]=(a[start+i]||0)*win[i]
  spectrum(re,im)
  let max=0
  for(let j=lo;j<hi;j++)max=Math.max(max,re[j])
  if(max<.04)continue
  for(let j=lo;j<hi;j++){
   const l=re[j-1],m=re[j],r=re[j+1]
   if(m<max*.12||m<=l||m<=r)continue
   const freq=hz*(j+.5*(l-r)/(l-2*m+r))
   const note=69+12*Math.log2(freq/440),nearest=Math.round(note)
   hist[nearest%12]+=Math.sqrt(m)*(1-Math.abs(note-nearest))
  }
 }
 const sum=hist.reduce((a,b)=>a+b,0)
 return hist.map(x=>x/(sum||1))
}
function hear(i){
 ctx.resume()
 const osc=ctx.createOscillator(),g=ctx.createGain(),t=ctx.currentTime
 osc.frequency.value=261.625565*2**(i/12)
 osc.connect(g);g.connect(gain)
 g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(.35,t+.015);g.gain.exponentialRampToValueAtTime(.0001,t+.85)
 osc.start();osc.stop(t+.86)
}
function results(hist){
 const [k,b]=rank(hist),ok=k.score>.38&&hist.filter(x=>x>.04).length>=3
 const close=k.score-b.score<.1
 $('primary').textContent=ok?label(k):'無法判定'
 $('alt').textContent=ok?'另一種可能　'+label(b):'可辨識的調性特徵不足'
 $('hint').textContent=!ok?'請試試音高較清楚的片段。':close?'兩個調性接近，建議試聽主音。':'橘色標示主音，綠色標示調內音。'
 $('scale').textContent=ok?scaleFor(k).join('  '):'可按琴鍵試聽'
 $('keys').replaceChildren();$('bars').replaceChildren()
 let whites=0
 for(let i=0;i<12;i++){
  const black=names[i].includes('♯')
  const key=document.createElement('button')
  const cls=!ok?'':i===k.root?'root':(k.minor?[2,3,5,7,8,10]:[2,4,5,7,9,11]).includes((i-k.root+12)%12)?'in':''
  key.className=cls
  if(black){key.classList.add('black');key.style.left=(whites*100/7-4.25)+'%'}else whites++
  key.textContent=names[i];key.onclick=()=>hear(i);$('keys').append(key)
  const div=document.createElement('div'),bar=document.createElement('i'),num=document.createElement('small')
  num.textContent=Math.round(hist[i]*100)+'%'
  bar.style.height=hist[i]/(Math.max(...hist)||1)*73+'px';bar.className=cls
  div.append(num,bar,names[i]);$('bars').append(div)
 }
}
function demo(){
 const sr=44100,buf=ctx.createBuffer(1,sr*10,sr),a=buf.getChannelData(0)
 // 由低至高、再返回主音的基本音階練習
 const notes=[0,2,4,5,7,9,11,12,11,9,7,5,4,2,0]
 notes.forEach((m,i)=>{
  const hz=261.625565*2**(m/12),s=Math.floor(i*.62*sr)
  for(let j=0;j<Math.min(sr*1.3,a.length-s);j++){
   const t=j/sr,q=t*hz*2*Math.PI
   a[s+j]=a[s+j]+Math.min(1,t*130)*Math.exp(-3.6*t)*(.46*Math.sin(q)+.14*Math.sin(2*q)+.045*Math.sin(3*q))
  }
 })
 return buf
}
const clock=t=>String(Math.floor(t/60)).padStart(2,'0')+':'+String(Math.floor(t%60)).padStart(2,'0')
function position(){return offset+(source?(ctx.currentTime-started):0)}
function draw(){
 if(!track)return
 const c=document.querySelector('canvas'),g=c.getContext('2d')
 const w=c.clientWidth,h=c.clientHeight,dpr=devicePixelRatio||1
 if(c.width!==Math.round(w*dpr)||c.height!==Math.round(h*dpr)){c.width=Math.round(w*dpr);c.height=Math.round(h*dpr)}
 g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,w,h)
 const t=Math.min(position(),track.duration),x=t/track.duration*w
 const count=Math.floor(w/5)
 for(let i=0;i<count;i++){
  const a=Math.floor(i*peaks.length/count),b=Math.ceil((i+1)*peaks.length/count)
  const v=Math.max(...peaks.slice(a,b)),height=Math.max(3,v*h*.88)
  g.fillStyle=i*5<x?'#ff9260':'#86e4d3'
  g.fillRect(i*5,(h-height)/2,3,height)
 }
 g.fillStyle='#ff9366';g.fillRect(x,0,2,h)
 $('seek').value=t/track.duration*1000;$('now').textContent=clock(t)
}
// 依播放器的時間讀取附近約 85 毫秒的音訊。只分析檔案，琴鍵試聽不會干擾結果。
const fftSize=8192,real=new Float64Array(fftSize),imag=new Float64Array(fftSize)
const windowSize=Math.min(fftSize,Math.round(ctx.sampleRate*.085))
const hann=Float64Array.from({length:windowSize},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/(windowSize-1)))
function pitchAt(time){
 const start=Math.round(time*track.sampleRate-windowSize/2)
 const left=track.getChannelData(0),right=track.getChannelData(track.numberOfChannels-1)
 real.fill(0);imag.fill(0)
 let power=0
 for(let j=0;j<windowSize;j++){
  const i=start+j
  if(i<0||i>=track.length)continue
  const v=(left[i]+right[i])*.5
  power+=v*v;real[j]=v*hann[j]
 }
 if(power/windowSize<.0000005)return null
 spectrum(real,imag)
 const bin=track.sampleRate/fftSize
 let best=0,freq=0,total=0,second=0,peak=0
 for(let j=Math.ceil(75/bin);j<=Math.floor(1600/bin);j++){
  const m=real[j],l=real[j-1],r=real[j+1]
  total+=m*m
  if(m<l||m<=r)continue
  const pos=j+.5*(l-r)/(l+r-2*m)
  // 以泛音輔助辨識基頻，避免只選到最強的高八度泛音。
  let score=m
  for(let k=2;k<=5;k++){
   const n=Math.round(k*pos)
   if(n>=fftSize/2-1)break
   score+=Math.min(m*1.8,Math.max(real[n-1],real[n],real[n+1]))/k
  }
  if(pos*bin<145)score*=.74
  if(score>best){
   second=best;best=score;freq=pos*bin;peak=m
  }else second=Math.max(second,score)
 }
 if(!freq||peak*peak<total*.045*windowSize/4096||second>best*.96)return null
 return {midi:Math.round(69+12*Math.log2(freq/440)),freq}
}
// 兩個播放器取用同一組偵測結果，跳轉時只計算需要的片段。
const hop=.04
const framesByTime=new Map()
function rawNote(i){
 if(i<0||i*hop>=track.duration)return null
 if(!framesByTime.has(i))framesByTime.set(i,pitchAt((i+.5)*hop))
 return framesByTime.get(i)
}
function frameNote(i){
 const n=rawNote(i)
 if(!n)return null
 return [rawNote(i-1),rawNote(i+1)].some(v=>v?.midi===n.midi)?n:null
}
let litKey=null,lastCheck=-1
function displayPitch(note){
 const midi=note?.midi,key=note?$('keys').children[midi%12]:null
 if(key!==litKey){
  litKey?.classList.remove('playing')
  key?.classList.add('playing')
  litKey=key
 }
 $('pitch').textContent=note?names[midi%12]+(Math.floor(midi/12)-1):'—'
 $('hz').textContent=note?Math.round(note.freq)+' Hz':(source||tone)?'音高不明':'播放時顯示'
}
function tick(){
 draw()
 if(!source)return
 const t=position()
 const frame=Math.floor(t/hop)
 if(frame!==lastCheck){lastCheck=frame;displayPitch(frameNote(frame))}
 raf=requestAnimationFrame(tick)
}
function stop(){
 if(source){offset=position();source.onended=null;source.stop();source.disconnect();source=null}
 lastCheck=-1;if(!tone)displayPitch(null)
 cancelAnimationFrame(raf);$('symbol').setAttribute('d','M7 4v16l13-8z');$('play').setAttribute('aria-label','播放')
}
function play(){
 if(!track)return
 ctx.resume()
 if(tone)pauseTone()
 if(offset>=track.duration)offset=0
 const s=ctx.createBufferSource();source=s;s.buffer=track;s.connect(gain)
 s.onended=()=>{if(source===s){stop();offset=0;if(loop)play();else draw()}}
 started=ctx.currentTime;s.start(0,offset)
 $('symbol').setAttribute('d','M6 4h4v16H6zM14 4h4v16h-4z');$('play').setAttribute('aria-label','暫停');tick()
}
$('play').onclick=()=>source?stop():play()
$('seek').oninput=e=>{
 if(!track)return
 const running=!!source;stop();offset=e.target.value/1000*track.duration
 if(running)play();else draw()
}
$('rate').onclick=()=>{loop=!loop;$('rate').setAttribute('aria-pressed',String(loop))}
function volume(){gain.gain.value=muted?0:Number($('volume').value);$('mute').classList.toggle('off',muted);$('mute').setAttribute('aria-label',muted?'取消靜音':'靜音')}
$('mute').onclick=()=>{muted=!muted;volume()};$('volume').oninput=()=>{muted=false;volume()};volume()
async function loadFile(file){
 const id=++job
 pauseTone();stop();$('status').textContent='正在開啟音檔…'
 try{
  if(file&&file.size>100*1024*1024)throw Error('檔案超過 100 MB，請選擇較小的檔案。')
  const buf=file?await ctx.decodeAudioData(await file.arrayBuffer()):demo()
  if(id!==job)return
  if(buf.duration>900)throw Error("檔案超過 15 分鐘，請選擇較短的片段。")
  const hist=await analyze(buf,id)
  if(id!==job)return
  const a=buf.getChannelData(0),b=buf.getChannelData(buf.numberOfChannels-1)
  peaks=Array.from({length:1200},(_,i)=>{
   let m=0
   for(let j=Math.floor(i*a.length/1200);j<(i+1)*a.length/1200;j+=Math.max(1,Math.floor(a.length/600000)))m=Math.max(m,Math.abs(a[j]),Math.abs(b[j]))
   return m
  })
  const peak=Math.max(...peaks)||1;peaks=peaks.map(x=>Math.sqrt(x/peak))
  pauseTone();stop();track=buf;offset=0;framesByTime.clear();toneOffset=0;updateTone()
  $('status').textContent='';$('tag').textContent=file?'本機':'示範'
  $('name').textContent=file?file.name:'合成音階練習';$('demo').hidden=!file
  $('total').textContent=clock(buf.duration);$('length').textContent=Math.round(buf.sampleRate/100)/10+' kHz'
  results(hist);draw()
 }catch(e){if(id===job)$('status').textContent=(e.message.startsWith('檔案超過')?e.message:'無法解碼，請換一個有效的 MP3 或 WAV。')+' 下方保留上次的結果。'}
}
$('file').onchange=e=>{const f=e.target.files[0];if(f)loadFile(f);e.target.value=''}
$('load').onclick=()=>$('file').click();$('demo').onclick=()=>loadFile()
$('info').onclick=()=>document.querySelector('dialog').showModal()
$('close').onclick=()=>document.querySelector('dialog').close()
window.onresize=draw
window.ondragover=e=>{e.preventDefault();$('drop').hidden=false}
window.ondragleave=e=>{if(!e.relatedTarget)$('drop').hidden=true}
window.ondrop=e=>{e.preventDefault();$('drop').hidden=true;const f=e.dataTransfer.files[0];if(f)loadFile(f)}
// 第二個播放器只有振盪器，音量、時鐘與音檔來源分開。
const toneGain=ctx.createGain()
toneGain.connect(ctx.destination)
$('toneVolume').oninput=()=>toneGain.gain.setTargetAtTime(.3*Number($('toneVolume').value),ctx.currentTime,.008)
toneGain.gain.value=.3*Number($('toneVolume').value)
let tone=null,toneOffset=0,toneTimer
function tonePosition(){
 return tone?Math.min(track.duration,Math.max(toneOffset,ctx.currentTime-tone.origin)):toneOffset
}
function updateTone(){
 const pos=tonePosition()
 $('toneTime').textContent=clock(pos)+' / '+clock(track.duration)
 $('toneSeek').value=10000*pos/track.duration
 if(!tone)return
 const n=frameNote(Math.floor(pos/hop))
 displayPitch(n)
 if(n){
  const cents=Math.round(1200*Math.log2(n.freq/440)-100*(n.midi-69))
  $('tuning').textContent=$('pitch').textContent+'　'+n.freq.toFixed(1)+' Hz　'+(cents>0?'+':'')+cents+' 音分'
 }else $('tuning').textContent='—'
}
function pauseTone(){
 if(!tone)return
 toneOffset=tonePosition()
 clearInterval(toneTimer)
 const {osc,env}=tone,now=ctx.currentTime
 env.gain.cancelScheduledValues(now)
 env.gain.setTargetAtTime(0,now,.002)
 osc.stop(now+.012)
 tone=null
 $('tonePlay').setAttribute('aria-label','播放偵測音高')
 $('toneIcon').setAttribute('d','M7 4v16l13-8z')
 $('tuning').textContent='合成單音'
 displayPitch(null);updateTone()
}
function scheduleTone(){
 if(!tone)return
 const now=ctx.currentTime
 if(now>=tone.origin+track.duration){pauseTone();toneOffset=0;updateTone();return}
 // 提前排程，用短淡入淡出銜接不同音符，避免爆音。
 const {osc,env,origin}=tone
 if(tone.next<now-.04)tone.next=now
 while(tone.next<now+.24&&tone.next<origin+track.duration){
  const t=tone.next,i=Math.floor((t-origin)/hop+.00001)
  const n=frameNote(i)
  if(n)osc.frequency.setTargetAtTime(n.freq,t,.002)
  env.gain.setTargetAtTime(n?1:0,t,.003)
  tone.next=origin+(i+1)*hop
 }

 updateTone()
}
function playTone(){
 if(!track)return
 if(source)stop()
 ctx.resume()
 if(toneOffset>=track.duration)toneOffset=0
 const osc=ctx.createOscillator(),env=ctx.createGain()
 env.gain.value=0;osc.connect(env);env.connect(toneGain)
 const start=ctx.currentTime+.03
 tone={osc,env,origin:start-toneOffset,next:start}
 osc.start(start)
 env.gain.setTargetAtTime(0,tone.origin+track.duration,.002)
 osc.stop(tone.origin+track.duration+.012)
 $('tonePlay').setAttribute('aria-label','暫停偵測音高')
 $('toneIcon').setAttribute('d','M6 4h4v16H6zM14 4h4v16h-4z')
 toneTimer=setInterval(scheduleTone,32)
 scheduleTone()
}
$('tonePlay').onclick=()=>tone?pauseTone():playTone()
$('toneSeek').oninput=e=>{
 if(!track)return
 const target=Number(e.target.value)*track.duration/10000
 const running=!!tone
 pauseTone();toneOffset=target;updateTone()
 if(running&&target<track.duration)playTone()
}
loadFile()
