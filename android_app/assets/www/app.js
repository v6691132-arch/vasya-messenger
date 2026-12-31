
const _APK_HTTP = "https://previously-logical-sawfly.cloudpub.ru";
const _APK_WS = "wss://previously-logical-sawfly.cloudpub.ru";
const _origFetch = window.fetch;
window.fetch = function(input, init) {
  if (typeof input === "string" && input.startsWith("/")) input = _APK_HTTP + input;
  return _origFetch(input, init);
};
const _OrigWS = window.WebSocket;
window.WebSocket = function(u, p) {
  if (typeof u === "string" && u.includes("/ws")) u = _APK_WS + "/ws";
  return p ? new _OrigWS(u, p) : new _OrigWS(u);
};

let userPhone=localStorage.getItem("v_phone")||"",username=localStorage.getItem("v_name")||"",mySid=localStorage.getItem("v_sid")||"",myUname=localStorage.getItem("v_uname")||"",myAvatar=localStorage.getItem("v_avatar")||"",tempPhone="";
let savedContacts=JSON.parse(localStorage.getItem("v_contacts")||"[]"),onlinePhones=new Set(),usersMap={},allMsgs=[],currentChat="global",selectedMsgId=null;
const devInfo=navigator.platform+" ("+(navigator.userAgent.includes("Mobile")?"Телефон":"ПК")+")";
const ws=new WebSocket((location.protocol==="https:"?"wss:":"ws:")+"//"+location.host+"/ws");

async function getChatKey(p1,p2){
  const raw=await crypto.subtle.digest("SHA-256",new TextEncoder().encode([p1,p2].sort().join(":vasya_e2ee:")));
  return crypto.subtle.importKey("raw",raw,{name:"AES-GCM"},false,["encrypt","decrypt"]);
}
async function e2eeEncrypt(plain,peer){
  if(!plain||peer==="global"||!crypto.subtle)return plain;
  const key=await getChatKey(userPhone,peer),iv=crypto.getRandomValues(new Uint8Array(12));
  const enc=await crypto.subtle.encrypt({name:"AES-GCM",iv:iv},key,new TextEncoder().encode(plain));
  const buf=new Uint8Array(12+enc.byteLength);buf.set(iv,0);buf.set(new Uint8Array(enc),12);
  let bin="";for(let i=0;i<buf.length;i++)bin+=String.fromCharCode(buf[i]);
  return "ENC:"+btoa(bin);
}
async function e2eeDecrypt(cipher,peer){
  if(!cipher||typeof cipher!=="string"||!cipher.startsWith("ENC:")||!crypto.subtle)return cipher;
  try{
    const bin=atob(cipher.slice(4)),buf=new Uint8Array(bin.length);
    for(let i=0;i<bin.length;i++)buf[i]=bin.charCodeAt(i);
    const key=await getChatKey(userPhone,peer);
    const dec=await crypto.subtle.decrypt({name:"AES-GCM",iv:buf.slice(0,12)},key,buf.slice(12));
    return new TextDecoder().decode(dec);
  }catch(e){return "🔒 Зашифровано";}
}

const eBox=document.getElementById("emoji-box");
["😀","😂","🥰","😎","😭","😡","👍","👎","❤️","🔥","🎉","🙏","👌","🤝","💯","🤔","😱","🥳","😴","💩"].forEach(em=>{
  const s=document.createElement("span");s.innerText=em;s.style.cursor="pointer";
  s.onclick=()=>{document.getElementById("messageText").value+=em;};eBox.appendChild(s);
});
function toggleEmojiPicker(){eBox.style.display=eBox.style.display==="flex"?"none":"flex";}
function sendAuthWs(){if(ws.readyState===1&&userPhone&&mySid)ws.send(JSON.stringify({type:"auth",phone:userPhone,sid:mySid}));}
function getAvatarHtml(name,avatar,size=48,bg="#2b5278",badge=false){
  const dot=badge?'<span style="position:absolute;bottom:2px;right:2px;width:11px;height:11px;background:#4cd964;border:2px solid #0e1621;border-radius:50%"></span>':'';
  const inner=avatar?`<img src="${avatar}" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`:(name?name[0].toUpperCase():"В");
  return `<div class="avatar" style="width:${size}px;height:${size}px;background:${bg};position:relative;flex-shrink:0">${inner}${dot}</div>`;
}
function uploadAvatar(input){
  const file=input.files[0];if(!file)return;
  const img=new Image(),reader=new FileReader();
  reader.onload=e=>{img.onload=async ()=>{const c=document.createElement("canvas"),s=160;c.width=s;c.height=s;const ctx=c.getContext("2d"),min=Math.min(img.width,img.height);ctx.drawImage(img,(img.width-min)/2,(img.height-min)/2,min,min,0,0,s,s);myAvatar=c.toDataURL("image/jpeg",0.75);localStorage.setItem("v_avatar",myAvatar);updateUI();await fetch("/api/update_user",{method:"POST",body:JSON.stringify({phone:userPhone,avatar:myAvatar})});};img.src=e.target.result;};
  reader.readAsDataURL(file);input.value="";
}
let mediaRec=null,audioChunks=[],isRecording=false,isRecLocked=false,recStart=0,recInt=null,touchStartX=0,touchStartY=0,activeAudio=null,activePlayBtn=null;
function fmtSec(s){s=Math.max(0,Math.round(s||0));return Math.floor(s/60)+":"+String(s%60).padStart(2,"0");}

async function beginVoiceRec(e){return;}
function moveVoiceRec(e){
  if(!isRecording||isRecLocked)return;
  const t=e.touches?e.touches[0]:e,dx=t.clientX-touchStartX,dy=t.clientY-touchStartY;
  if(dx<-65)cancelVoiceRec();
  else if(dy<-55){isRecLocked=true;document.getElementById("voice-lock-badge").style.display="none";document.getElementById("recHint").style.display="none";document.getElementById("recLockedBtns").style.display="flex";}
}
function endVoiceTouch(){if(isRecording&&!isRecLocked)finishVoiceRec();}
function stopRecCleanup(){clearInterval(recInt);isRecording=false;isRecLocked=false;document.getElementById("rec-overlay").style.display="none";document.getElementById("voice-lock-badge").style.display="none";if(mediaRec&&mediaRec.stream)mediaRec.stream.getTracks().forEach(tr=>tr.stop());}
function cancelVoiceRec(){if(!mediaRec)return;mediaRec.onstop=null;try{mediaRec.stop();}catch(e){}stopRecCleanup();}
function finishVoiceRec(){
  if(!mediaRec)return;
  const dur=Math.max(1,Math.round((Date.now()-recStart)/1000));
  mediaRec.onstop=()=>{const blob=new Blob(audioChunks,{type:"audio/webm"}),r=new FileReader();r.onload=ev=>ws.send(JSON.stringify({user:username,phone:userPhone,to:currentChat,audio:ev.target.result,dur:dur,time:new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}));r.readAsDataURL(blob);};
  try{mediaRec.stop();}catch(e){}stopRecCleanup();
}
var micEl=document.getElementById("micBtn");
micEl.addEventListener("touchstart",e=>{e.preventDefault();beginVoiceRec(e);});
micEl.addEventListener("touchmove",e=>{e.preventDefault();moveVoiceRec(e);});
micEl.addEventListener("touchend",e=>{e.preventDefault();endVoiceTouch();});
micEl.addEventListener("mousedown",beginVoiceRec);window.addEventListener("mousemove",moveVoiceRec);window.addEventListener("mouseup",endVoiceTouch);

const playSvg='<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
const pauseSvg='<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>';
function buildVoiceHtml(d){
  const bars=[8,14,20,12,24,18,10,22,16,25,14,19,11,23,17,9,21,15,12,20,14,18,10,13];
  const wave=bars.map((h,i)=>`<div class="voice-bar" data-idx="${i}" style="height:${h}px"></div>`).join("");
  return `<div class="voice-box" onclick="event.stopPropagation()"><button class="voice-play" onclick="togglePlayVoice(this,'${d.id}')">${playSvg}</button><div style="flex:1"><div class="voice-wave" onclick="seekVoice(event,this)">${wave}</div><div class="voice-dur" id="vdur-${d.id}">${fmtSec(d.dur||3)}</div></div></div>`;
}
function togglePlayVoice(btn,id){
  const m=allMsgs.find(x=>x.id===id);if(!m||!m.audio)return;
  if(activeAudio&&activePlayBtn===btn){if(activeAudio.paused){activeAudio.play();btn.innerHTML=pauseSvg;}else{activeAudio.pause();btn.innerHTML=playSvg;}return;}
  if(activeAudio){activeAudio.pause();if(activePlayBtn)activePlayBtn.innerHTML=playSvg;}
  const au=new Audio(m.audio);activeAudio=au;activePlayBtn=btn;btn.innerHTML=pauseSvg;
  const bars=btn.closest(".voice-box").querySelectorAll(".voice-bar"),durEl=document.getElementById("vdur-"+id);
  au.ontimeupdate=()=>{const tot=isFinite(au.duration)?au.duration:(m.dur||3),cnt=Math.floor((tot>0?au.currentTime/tot:0)*bars.length);bars.forEach((b,i)=>b.classList.toggle("active",i<=cnt));if(durEl)durEl.innerText=fmtSec(au.currentTime)+" / "+fmtSec(tot);};
  au.onended=()=>{btn.innerHTML=playSvg;bars.forEach(b=>b.classList.remove("active"));if(durEl)durEl.innerText=fmtSec(m.dur||au.duration);activeAudio=null;};
  au.play();
}
function seekVoice(e,w){if(!activeAudio)return;const r=w.getBoundingClientRect(),p=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width));if(isFinite(activeAudio.duration))activeAudio.currentTime=p*activeAudio.duration;}
function sendMedia(i){const f=i.files[0];if(!f)return;if(f.size>25*1024*1024){alert("Макс. 25 МБ");i.value="";return;}const isVid=f.type.startsWith("video/"),r=new FileReader();r.onload=e=>{const p={user:username,phone:userPhone,to:currentChat,time:new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})};if(isVid)p.video=e.target.result;else p.img=e.target.result;ws.send(JSON.stringify(p));};r.readAsDataURL(f);i.value="";}

let pc=null,localStream=null,callPeer=null,pendingOffer=null,callIsVideo=false,callTimer=null,callSec=0;
const rtcCfg={iceServers:[{urls:"stun:https://google.com"}]};
function showCallUI(peer,st,inc=false,vid=false){callPeer=peer;callIsVideo=vid;const u=usersMap[peer]||{name:peer};document.getElementById("callPeerName").innerText=u.name;document.getElementById("callAvatar").innerText=u.name[0].toUpperCase();document.getElementById("callStatus").innerText=st;document.getElementById("acceptCallBtn").style.display=inc?"block":"none";document.getElementById("remoteVideo").style.display=vid?"block":"none";document.getElementById("localVideo").style.display=vid?"block":"none";document.getElementById("call-screen").style.display="flex";}
function startCallTimer(){callSec=0;clearInterval(callTimer);callTimer=setInterval(()=>{callSec++;document.getElementById("callStatus").innerText=fmtSec(callSec);},1000);}
async function setupPC(target,vid){pc=new RTCPeerConnection(rtcCfg);localStream=await navigator.mediaDevices.getUserMedia({audio:true,video:vid});if(vid)document.getElementById("localVideo").srcObject=localStream;localStream.getTracks().forEach(t=>pc.addTrack(t,localStream));pc.ontrack=e=>{if(vid)document.getElementById("remoteVideo").srcObject=e.streams[0];else document.getElementById("remoteAudio").srcObject=e.streams[0];};pc.onicecandidate=e=>{if(e.candidate)ws.send(JSON.stringify({type:"call_ice",from:userPhone,to:target,candidate:e.candidate}));};}
async function startCall(target,vid=false){if(!target||target==="global")return;try{showCallUI(target,vid?"Видеозвонок...":"Вызов...",false,vid);await setupPC(target,vid);const offer=await pc.createOffer();await pc.setLocalDescription(offer);ws.send(JSON.stringify({type:"call_offer",from:userPhone,to:target,offer:offer,video:vid}));}catch(e){alert("Нет доступа к камере/микрофону");endCall(false);}}
async function acceptCall(){if(!pendingOffer||!callPeer)return;try{document.getElementById("acceptCallBtn").style.display="none";document.getElementById("callStatus").innerText="Соединение...";await setupPC(callPeer,callIsVideo);await pc.setRemoteDescription(new RTCSessionDescription(pendingOffer));const ans=await pc.createAnswer();await pc.setLocalDescription(ans);ws.send(JSON.stringify({type:"call_answer",from:userPhone,to:callPeer,answer:ans}));pendingOffer=null;startCallTimer();}catch(e){endCall(true);}}
function endCall(notify){if(notify&&callPeer)ws.send(JSON.stringify({type:"call_end",from:userPhone,to:callPeer}));clearInterval(callTimer);if(pc){pc.close();pc=null;}if(localStream){localStream.getTracks().forEach(t=>t.stop());localStream=null;}document.getElementById("remoteVideo").srcObject=null;document.getElementById("localVideo").srcObject=null;document.getElementById("call-screen").style.display="none";callPeer=null;pendingOffer=null;}
function callFromTab(){if(!savedContacts.length){alert("Сначала добавьте друга через +");return;}const pick=prompt("Кому позвонить:\n\n"+savedContacts.map((c,i)=>`${i+1}. ${c.name}`).join("\n"));const c=savedContacts[parseInt(pick)-1];if(c)startCall(c.phone,false);}
if(userPhone&&username){document.getElementById("auth-screen").style.display="none";updateUI();loadSessions();}
async function loadSessions(){if(!userPhone)return;const r=await fetch("/api/profile?phone="+encodeURIComponent(userPhone)+"&sid="+encodeURIComponent(mySid));const d=await r.json();if(d.kicked){alert("Сеанс завершён!");localStorage.clear();location.reload();return;}if(d.ok){username=d.name;localStorage.setItem("v_name",username);myUname=d.username||"";localStorage.setItem("v_uname",myUname);if(d.avatar!==undefined){myAvatar=d.avatar;localStorage.setItem("v_avatar",myAvatar);}updateUI();const list=d.sessions||[];document.getElementById("sessionsBadge").innerText=list.length+" ›";const cur=list.find(s=>s.id===mySid)||{device:devInfo,time:"Сейчас",id:mySid,online:true};document.getElementById("currentSessionBox").innerHTML=`<div style="font-weight:bold;font-size:15px">${cur.device}</div><div style="font-size:12px;margin-top:4px"><span style="color:#4cd964;font-weight:bold">В сети</span> • Текущий сеанс</div>`;const others=list.filter(s=>s.id!==mySid).reverse(),oBox=document.getElementById("otherSessionsBox");oBox.innerHTML=others.length?others.map(s=>`<div class="settings-row"><div><div style="font-weight:bold;font-size:14px">${s.device}</div><div style="font-size:12px;margin-top:3px">${s.online?'<span style="color:#4cd964;font-weight:bold">В сети</span>':`<span style="color:#8b9bb4">Не в сети (был ${s.last_seen||s.time})</span>`}</div></div><button onclick="stopSession('${s.id}')" style="background:#ff595a;color:#fff;border:none;padding:6px 12px;border-radius:8px;font-size:12px;font-weight:bold">Завершить</button></div>`).join(""):`<div style="padding:15px;font-size:13px;color:#8b9bb4;text-align:center">Других активных сеансов нет</div>`;}}
async function stopSession(id){if(confirm("Остановить сеанс?")){await fetch("/api/kill_session",{method:"POST",body:JSON.stringify({phone:userPhone,target_sid:id})});loadSessions();}}
function openSessionsView(){document.getElementById("tab-settings").classList.remove("active");document.getElementById("bottom-nav").style.display="none";document.getElementById("addBtn").style.display="none";document.getElementById("sessions-view").style.display="flex";document.getElementById("backBtn").style.display="flex";syncHeaderMode(true,"Активные сеансы");loadSessions();}
function closeSubViews(){document.getElementById("chat-room").classList.remove("open");if(typeof cancelReply==="function")cancelReply();document.getElementById("sessions-view").style.display="none";document.getElementById("callAudioBtn").style.display="none";document.getElementById("callVideoBtn").style.display="none";document.getElementById("callBtnsPill").style.display="none";document.getElementById("headerSubtitle").style.display="none";currentChat="global";eBox.style.display="none";document.getElementById("bottom-nav").style.display="flex";document.getElementById("addBtn").style.display="flex";document.getElementById("backBtn").style.display="none";}
function closeChatRoom(){const s=document.getElementById("sessions-view").style.display==="flex";closeSubViews();document.getElementById(s?"tab-settings":"tab-chats").classList.add("active");syncHeaderMode(false,s?"Настройки":"Вася");}
async function requestCode(){tempPhone=document.getElementById("phoneInput").value.trim();const r=await fetch("/api/send_code",{method:"POST",body:JSON.stringify({phone:tempPhone})});const d=await r.json();if(d.ok){document.getElementById("step-phone").style.display="none";document.getElementById("step-code").style.display="block";alert("Код отправлен! Посмотрите его в Termux.");}else alert(d.error);}
async function submitCode(){const r=await fetch("/api/verify_code",{method:"POST",body:JSON.stringify({phone:tempPhone,code:document.getElementById("codeInput").value.trim(),device:devInfo})});const d=await r.json();if(d.ok){if(d.is_new){document.getElementById("step-code").style.display="none";document.getElementById("step-profile").style.display="block";}else{userPhone=tempPhone;username=d.name;mySid=d.session_id;myUname=d.username||"";myAvatar=d.avatar||"";localStorage.setItem("v_phone",userPhone);localStorage.setItem("v_name",username);localStorage.setItem("v_sid",mySid);localStorage.setItem("v_uname",myUname);localStorage.setItem("v_avatar",myAvatar);document.getElementById("auth-screen").style.display="none";updateUI();sendAuthWs();loadSessions();}}else alert(d.error);}
async function finishSetup(){userPhone=tempPhone;username=document.getElementById("nameInput").value.trim()||("Пользователь "+tempPhone.slice(-4));const r=await fetch("/api/register",{method:"POST",body:JSON.stringify({phone:userPhone,name:username,device:devInfo})});const d=await r.json();mySid=d.session_id;myUname=d.username||"";myAvatar="";localStorage.setItem("v_phone",userPhone);localStorage.setItem("v_name",username);localStorage.setItem("v_sid",mySid);localStorage.setItem("v_uname",myUname);document.getElementById("auth-screen").style.display="none";updateUI();sendAuthWs();loadSessions();}
function updateUI(){document.getElementById("profileName").innerText=username;document.getElementById("profilePhone").innerText=userPhone;const av=document.getElementById("profileAvatar");av.innerHTML=myAvatar?`<img src="${myAvatar}" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`:username[0].toUpperCase();document.getElementById("profileUname").innerText=myUname?"@"+myUname+" ›":"указать ›";}
function switchTab(t,b){closeSubViews();document.querySelectorAll(".tab-view").forEach(e=>e.classList.remove("active"));document.querySelectorAll(".nav-btn").forEach(e=>e.classList.remove("active"));document.getElementById("tab-"+t).classList.add("active");b.classList.add("active");syncHeaderMode(false,{chats:"Вася",calls:"Звонки",settings:"Настройки"}[t]);if(t==="settings")loadSessions();}
function openChatRoom(target="global",title="Общий чат Васи"){currentChat=target;setTimeout(()=>{if(document.getElementById("chat-room").classList.contains("open"))document.getElementById("tab-chats").classList.remove("active");},260);document.getElementById("bottom-nav").style.display="none";document.getElementById("addBtn").style.display="none";document.getElementById("chat-room").classList.add("open");document.getElementById("backBtn").style.display="flex";const isDm=target!=="global";document.getElementById("callAudioBtn").style.display=isDm?"flex":"none";document.getElementById("callVideoBtn").style.display=isDm?"flex":"none";document.getElementById("callBtnsPill").style.display=isDm?"flex":"none";syncHeaderMode(true,title);updateHeaderSub();renderMessages();}
function openMsgMenu(id){const m=allMsgs.find(x=>x.id===id);if(!m)return;selectedMsgId=id;const isMine=m.phone===userPhone;document.getElementById("msgEditBtn").style.display=(isMine&&m.text)?"flex":"none";document.getElementById("msgDelBtn").style.display=isMine?"flex":"none";document.getElementById("msg-modal").style.display="flex";}
function closeMsgMenu(){document.getElementById("msg-modal").style.display="none";selectedMsgId=null;}
function sendReaction(em){if(selectedMsgId)ws.send(JSON.stringify({type:"react",id:selectedMsgId,emoji:em,phone:userPhone}));closeMsgMenu();}
async function editSelectedMsg(){const m=allMsgs.find(x=>x.id===selectedMsgId);closeMsgMenu();if(!m)return;const t=prompt("Изменить сообщение:",m.text);if(t&&t.trim()&&t.trim()!==m.text){const enc=await e2eeEncrypt(t.trim(),m.to||"global");ws.send(JSON.stringify({type:"edit",id:m.id,phone:userPhone,text:enc}));}}
function deleteSelectedMsg(){const id=selectedMsgId;closeMsgMenu();if(id&&confirm("Удалить сообщение у всех?"))ws.send(JSON.stringify({type:"delete",id:id,phone:userPhone}));}
function renderMessages(){const box=document.getElementById("messages");box.innerHTML="";if(currentChat!=="global"){const info=document.createElement("div");info.style.cssText="align-self:center;background:rgba(255,213,79,0.14);border:1px solid rgba(255,213,79,0.35);color:#ffe082;font-size:12px;padding:7px 14px;border-radius:10px;text-align:center;margin:4px auto 8px;max-width:88%";info.innerText="Приложение использует сквозное шифрование";box.appendChild(info);}allMsgs.filter(d=>{const to=d.to||"global";if(currentChat==="global")return to==="global";return(d.phone===userPhone&&to===currentChat)||(d.phone===currentChat&&to===userPhone);}).forEach(d=>{const isMine=d.phone===userPhone,uInfo=usersMap[d.phone]||{name:d.user,avatar:""},rObj=d.reactions||{};const rHtml=Object.keys(rObj).length?`<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:5px">${Object.entries(rObj).map(([em,arr])=>`<span onclick="event.stopPropagation();ws.send(JSON.stringify({type:'react',id:'${d.id}',emoji:'${em}',phone:userPhone}))" style="background:rgba(255,255,255,0.12);padding:2px 6px;border-radius:10px;font-size:12px">${em} ${arr.length}</span>`).join("")}</div>`:"";const row=document.createElement("div");row.style.cssText=`display:flex;align-items:flex-end;gap:8px;justify-content:${isMine?"flex-end":"flex-start"}`;if(!isMine&&currentChat==="global")row.innerHTML=getAvatarHtml(uInfo.name,uInfo.avatar,30,"#3a6d9c",false);const b=document.createElement("div");b.className="msg"+(isMine?" mine":"");b.onclick=()=>openMsgMenu(d.id);let bodyHtml=d.img?`<img src="${d.img}">`:d.video?`<video src="${d.video}" controls style="max-width:100%;border-radius:8px;margin-top:4px"></video>`:d.audio?buildVoiceHtml(d):`<div>${d.text}</div>`;b.innerHTML=`${(!isMine&&currentChat==="global")?`<div class="sender">${uInfo.name}</div>`:""}${bodyHtml}${rHtml}<div class="time">${d.edited?"изм. ":""}${d.time||""}</div>`;row.appendChild(b);box.appendChild(row);});box.scrollTop=box.scrollHeight;}
async function editName(){const n=prompt("Новое имя:",username);if(n&&n.trim()){username=n.trim();localStorage.setItem("v_name",username);updateUI();await fetch("/api/update_user",{method:"POST",body:JSON.stringify({phone:userPhone,name:username})});}}
async function editUsername(){const u=prompt("Username (без @):",myUname);if(u!==null){myUname=u.trim().replace(/^@+/,"").toLowerCase();localStorage.setItem("v_uname",myUname);updateUI();await fetch("/api/update_user",{method:"POST",body:JSON.stringify({phone:userPhone,username:myUname})});}}
async function logout(){if(confirm("Выйти?")){if(mySid)await fetch("/api/kill_session",{method:"POST",body:JSON.stringify({phone:userPhone,target_sid:mySid})});localStorage.clear();location.reload();}}
function toggleAddMenu(){const m=document.getElementById("add-modal");m.style.display=m.style.display==="flex"?"none":"flex";}
function renderContacts(){const tab=document.getElementById("tab-chats");document.querySelectorAll(".friend-item").forEach(e=>e.remove());savedContacts.forEach(c=>{const u=usersMap[c.phone]||c,on=onlinePhones.has(c.phone);const lastDm=allMsgs.filter(m=>(m.phone===userPhone&&m.to===c.phone)||(m.phone===c.phone&&m.to===userPhone)).slice(-1)[0];const preview=lastDm?(lastDm.img?"Фото":lastDm.video?"Видео":lastDm.audio?"Голосовое":lastDm.text):c.phone;const div=document.createElement("div");div.className="chat-item friend-item";div.onclick=()=>openChatRoom(c.phone,u.name);div.innerHTML=`${getAvatarHtml(u.name,u.avatar,48,"#3a6d9c",on)}<div style="flex:1"><div style="display:flex;justify-content:space-between"><span style="font-weight:bold">${u.name} </span><span style="font-size:12px;color:${on?'#4cd964':'#8b9bb4'}">${on?'В сети':'Не в сети'}</span></div><div style="font-size:13px;color:#8b9bb4">${preview}</div></div>`;tab.appendChild(div);});}
function saveContact(u,silent=false){if(!u||u.phone===userPhone)return;const idx=savedContacts.findIndex(c=>c.phone===u.phone);if(idx===-1)savedContacts.push(u);else savedContacts[idx]=Object.assign(savedContacts[idx],u);localStorage.setItem("v_contacts",JSON.stringify(savedContacts));renderContacts();if(!silent)alert("Контакт "+u.name+" добавлен!");}
async function addByPhone(){toggleAddMenu();const p=prompt("Номер телефона друга:");if(!p)return;const r=await fetch("/api/search?mode=phone&q="+encodeURIComponent(p.trim()));const d=await r.json();if(d.ok)saveContact(d.user);else alert(d.error);}
async function addByUsername(){toggleAddMenu();const u=prompt("Username друга:");if(!u)return;const r=await fetch("/api/search?mode=username&q="+encodeURIComponent(u.trim()));const d=await r.json();if(d.ok)saveContact(d.user);else alert(d.error);}
function inviteContact(){toggleAddMenu();const m="Привет! Заходи в мой мессенджер Вася: "+location.origin;if(navigator.share)navigator.share({title:"Вася",text:m,url:location.origin}).catch(()=>{});else{navigator.clipboard?.writeText(m);alert("Скопировано:\n"+m);}}
async function fromContacts(){toggleAddMenu();const r=await fetch("/api/search?mode=all");const d=await r.json();const o=(d.users||[]).filter(u=>u.phone!==userPhone);if(!o.length){alert("Пока никто не зарегистрировался.");return;}const pick=prompt("Пользователи Васи (введите номер):\n\n"+o.map((u,i)=>`${i+1}. ${u.name} (${u.phone})`).join("\n"));const idx=parseInt(pick)-1;if(o[idx])saveContact(o[idx]);}
ws.onopen=()=>{allMsgs=[];sendAuthWs();loadSessions();};
ws.onmessage=async e=>{const d=JSON.parse(e.data);if(d.type==="call_offer"){pendingOffer=d.offer;showCallUI(d.from,d.video?"Входящий видеозвонок...":"Входящий звонок...",true,!!d.video);return;}if(d.type==="call_answer"&&pc){await pc.setRemoteDescription(new RTCSessionDescription(d.answer));startCallTimer();return;}if(d.type==="call_ice"&&pc){try{await pc.addIceCandidate(new RTCIceCandidate(d.candidate));}catch(err){}return;}if(d.type==="call_end"){endCall(false);return;}if(d.type==="kick"&&d.phone===userPhone&&d.sid===mySid){alert("Сеанс завершён!");localStorage.clear();location.reload();return;}if(d.type==="users_sync"){usersMap=d.users||{};if(usersMap[userPhone]){myAvatar=usersMap[userPhone].avatar||"";updateUI();}renderContacts();renderMessages();return;}if(d.type==="user_updated"){usersMap[d.phone]={name:d.name,username:d.username,avatar:d.avatar};if(d.phone===userPhone){username=d.name;myUname=d.username;myAvatar=d.avatar;updateUI();}renderContacts();renderMessages();return;}if(d.type==="presence"){onlinePhones=new Set(d.online_phones||[]);renderContacts();updateHeaderSub();if(document.getElementById("sessions-view").style.display==="flex"||document.getElementById("tab-settings").classList.contains("active"))loadSessions();return;}if(d.type==="edit"){const m=allMsgs.find(x=>x.id===d.id);if(m){const peer=m.phone===userPhone?m.to:m.phone;m.text=await e2eeDecrypt(d.text,peer);m.edited=true;}renderMessages();renderContacts();return;}if(d.type==="delete"){allMsgs=allMsgs.filter(x=>x.id!==d.id);renderMessages();renderContacts();return;}if(d.type==="react_update"){const m=allMsgs.find(x=>x.id===d.id);if(m)m.reactions=d.reactions;renderMessages();return;}if(d.type==="clear"){if(d.chat==="global")allMsgs=allMsgs.filter(m=>(m.to||"global")!=="global");else allMsgs=allMsgs.filter(m=>!((m.phone===userPhone&&m.to===d.chat)||(m.phone===d.chat&&m.to===userPhone)||(m.phone===d.by&&m.to===userPhone)));renderMessages();renderContacts();return;}const to=d.to||"global";if(to!=="global"&&d.text){const peer=d.phone===userPhone?to:d.phone;d.text=await e2eeDecrypt(d.text,peer);}allMsgs.push(d);if(to==="global"){const uName=(usersMap[d.phone]?.name)||d.user;if(document.getElementById("lastMsgPreview"))document.getElementById("lastMsgPreview").innerText=uName+": "+(d.img?"Фото":d.video?"Видео":d.audio?"Голосовое":d.text);if(currentChat==="global")renderMessages();}else{const otherPhone=d.phone===userPhone?to:d.phone;const uInfo=usersMap[otherPhone]||{phone:otherPhone,name:d.phone===userPhone?otherPhone:d.user,username:"",avatar:""};saveContact(Object.assign({phone:otherPhone},uInfo),true);if(otherPhone===currentChat&&document.getElementById("chat-room").classList.contains("open")&&!document.hidden){renderMessages();}else{renderMessages();if(d.phone!==userPhone){const previewTxt=d.img?"📷 Фото":d.video?"🎥 Видео":d.audio?"🎤 Голосовое":(d.text||"Сообщение");showIncomingNotification(uInfo.name||otherPhone,previewTxt,otherPhone);}}}};

function toggleSendMic(){
  const hasText = document.getElementById("messageText").value.trim().length > 0;
  document.getElementById("micBtn").style.display = hasText ? "none" : "flex";
  document.getElementById("sendBtn").style.display = hasText ? "flex" : "none";
}

async function sendMessage(){const i=document.getElementById("messageText");if(i.value.trim()){const raw=i.value;i.value="";toggleSendMic();const enc=await e2eeEncrypt(raw,currentChat);ws.send(JSON.stringify({user:username,phone:userPhone,to:currentChat,text:enc,time:new Date().toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}));}}
function clearChat(){if(confirm("Очистить текущий чат?"))ws.send(JSON.stringify({type:"clear",chat:currentChat,phone:userPhone}));}
document.getElementById("messageText").addEventListener("keypress",e=>{if(e.key==="Enter")sendMessage();});
renderContacts();

let activeProfileTag = "";
function updateHeaderSub() {
  const sub = document.getElementById("headerSubtitle");
  if (!sub) return;
  if (document.getElementById("chat-room").classList.contains("open") && currentChat && currentChat !== "global") {
    const on = onlinePhones.has(currentChat);
    sub.style.display = "block";
    sub.innerText = on ? "в сети" : "был(а) недавно";
    sub.style.color = on ? "#3390ec" : "#8b9bb4";
  } else if (document.getElementById("chat-room").classList.contains("open") && currentChat === "global") {
    sub.style.display = "block";
    sub.innerText = "общий чат";
    sub.style.color = "#8b9bb4";
  } else {
    sub.style.display = "none";
  }
}
function openUserProfile() {
  if (!document.getElementById("chat-room").classList.contains("open") || !currentChat || currentChat === "global") return;
  const u = usersMap[currentChat] || savedContacts.find(c => c.phone === currentChat) || { phone: currentChat, name: document.getElementById("headerTitle").innerText, username: "", avatar: "" };
  const on = onlinePhones.has(currentChat);
  document.getElementById("profAvatarContainer").innerHTML = getAvatarHtml(u.name || "?", u.avatar, 104, "#3a6d9c", on);
  document.getElementById("profFullName").innerText = u.name || currentChat;
  const st = document.getElementById("profOnlineStatus");
  st.innerText = on ? "в сети" : "был(а) недавно";
  st.style.color = on ? "#3390ec" : "#8b9bb4";
  document.getElementById("profPhoneNum").innerText = currentChat;
  const cleanUname = (u.username || "").replace(/^@+/, "");
  activeProfileTag = cleanUname ? "@" + cleanUname : "";
  const tagEl = document.getElementById("profUserTag");
  
  if (activeProfileTag) {
    tagEl.innerText = activeProfileTag;
    tagEl.style.color = "#ffffff";
    
    
    
    
  } else {
    tagEl.innerText = "не указан";
    tagEl.style.color = "#8b9bb4";
    
  }
  document.getElementById("user-profile-modal").style.display = "flex";
}
function closeUserProfile() { document.getElementById("user-profile-modal").style.display = "none"; }
function copyUserUsername() {
  if (!activeProfileTag) return;
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(activeProfileTag).catch(() => {});
  else { const ta = document.createElement("textarea"); ta.value = activeProfileTag; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); }
  
  
  
  
  setTimeout(() => {    }, 1800);
}




// === Единая чистая логика шапки, слайда чата и свайпа ответов ===
let replyToMsg = null;

function setReplyTo(msgId) {
  const m = allMsgs.find(x => x.id === msgId);
  if (!m) return;
  const author = (usersMap[m.phone]?.name) || m.user || m.phone;
  const preview = m.img ? "Фото" : m.video ? "Видео" : m.audio ? "Голосовое" : (m.text || "");
  replyToMsg = { id: m.id, author: author, text: preview };
  document.getElementById("replyBarAuthor").innerText = author;
  document.getElementById("replyBarText").innerText = preview;
  document.getElementById("reply-bar").style.display = "flex";
  document.getElementById("messageText").focus();
}

function cancelReply() {
  replyToMsg = null;
  const bar = document.getElementById("reply-bar");
  if (bar) bar.style.display = "none";
}

function scrollToMsg(id) {
  const el = document.getElementById("msg-node-" + id);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.style.transition = "background 0.3s";
  el.style.background = "rgba(51, 144, 236, 0.25)";
  setTimeout(() => { el.style.background = ""; }, 900);
}

sendMessage = async function() {
  const i = document.getElementById("messageText");
  if (i.value.trim()) {
    const raw = i.value;
    i.value = "";
    toggleSendMic();
    const enc = await e2eeEncrypt(raw, currentChat);
    const payload = {
      user: username,
      phone: userPhone,
      to: currentChat,
      text: enc,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    };
    if (replyToMsg) {
      payload.reply = { id: replyToMsg.id, author: replyToMsg.author, text: replyToMsg.text };
      cancelReply();
    }
    ws.send(JSON.stringify(payload));
  }
};

renderMessages = function() {
  const box = document.getElementById("messages");
  box.innerHTML = "";
  if (currentChat !== "global") {
    const info = document.createElement("div");
    info.style.cssText = "align-self:center;background:rgba(255,213,79,0.14);border:1px solid rgba(255,213,79,0.35);color:#ffe082;font-size:12px;padding:7px 14px;border-radius:10px;text-align:center;margin:4px auto 8px;max-width:88%";
    info.innerText = "Приложение использует сквозное шифрование";
    box.appendChild(info);
  }
  allMsgs.filter(d => {
    const to = d.to || "global";
    if (currentChat === "global") return to === "global";
    return (d.phone === userPhone && to === currentChat) || (d.phone === currentChat && to === userPhone);
  }).forEach(d => {
    const isMine = d.phone === userPhone;
    const rObj = d.reactions || {};
    const rHtml = Object.keys(rObj).length ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:5px">${Object.entries(rObj).map(([em, arr]) => `<span onclick="event.stopPropagation();ws.send(JSON.stringify({type:'react',id:'${d.id}',emoji:'${em}',phone:userPhone}))" style="background:rgba(255,255,255,0.12);padding:2px 6px;border-radius:10px;font-size:12px">${em} ${arr.length}</span>`).join("")}</div>` : "";
    const quoteHtml = d.reply ? `<div class="reply-quote" onclick="event.stopPropagation();scrollToMsg('${d.reply.id}')"><div style="font-weight:bold;color:${isMine ? '#fff' : '#3390ec'}">${d.reply.author}</div><div style="opacity:0.85;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:210px">${d.reply.text}</div></div>` : "";

    const row = document.createElement("div");
    row.className = "msg-row";
    row.id = "msg-node-" + d.id;

    const ind = document.createElement("div");
    ind.className = "reply-indicator";
    ind.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/></svg>';

    const wrap = document.createElement("div");
    wrap.className = "msg-swipe-wrap" + (isMine ? " mine" : "");

    const b = document.createElement("div");
    b.className = "msg" + (isMine ? " mine" : "");
    b.onclick = () => openMsgMenu(d.id);
    let bodyHtml = d.img ? `<img src="${d.img}">` : d.video ? `<video src="${d.video}" controls style="max-width:100%;border-radius:8px;margin-top:4px"></video>` : d.audio ? buildVoiceHtml(d) : `<div>${d.text}</div>`;
    b.innerHTML = `${quoteHtml}${bodyHtml}${rHtml}<div class="time">${d.edited ? "изм. " : ""}${d.time || ""}</div>`;

    wrap.appendChild(b);
    row.appendChild(wrap);
    row.appendChild(ind);

    let sx = 0, sy = 0, dx = 0, swiping = false;
    row.addEventListener("touchstart", e => {
      sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; swiping = false;
      wrap.style.transition = "none";
    }, { passive: true });
    row.addEventListener("touchmove", e => {
      const cx = e.touches[0].clientX - sx, cy = e.touches[0].clientY - sy;
      if (!swiping && Math.abs(cx) > 10 && Math.abs(cx) > Math.abs(cy)) swiping = true;
      if (swiping && cx < 0) {
        dx = Math.max(-75, cx);
        wrap.style.transform = `translateX(${dx}px)`;
        const prog = Math.min(1, Math.abs(dx) / 50);
        ind.style.opacity = prog;
        ind.style.transform = `translateY(-50%) scale(${0.5 + 0.5 * prog})`;
      }
    }, { passive: true });
    row.addEventListener("touchend", () => {
      wrap.style.transition = "transform 0.18s ease-out";
      wrap.style.transform = "translateX(0)";
      ind.style.opacity = "0";
      ind.style.transform = "translateY(-50%) scale(0.5)";
      if (dx <= -48) {
        if (navigator.vibrate) navigator.vibrate(15);
        setReplyTo(d.id);
      }
      dx = 0;
    });
    box.appendChild(row);
  });
  box.scrollTop = box.scrollHeight;
};

openChatRoom = function(target = "global", title = "Чат") {
  currentChat = target;
  const cr = document.getElementById("chat-room");
  cr.style.visibility = "visible";
  cr.style.pointerEvents = "auto";
  void cr.offsetWidth;
  cr.classList.add("open");
  renderMessages();
};

closeChatRoom = function() {
  const s = document.getElementById("sessions-view").style.display === "flex";
  const cr = document.getElementById("chat-room");
  cr.classList.remove("open");
  cancelReply();
  document.getElementById("sessions-view").style.display = "none";
  document.getElementById(s ? "tab-settings" : "tab-chats").classList.add("active");
  currentChat = "global";
  setTimeout(() => {
    if (!cr.classList.contains("open")) {
      cr.style.visibility = "hidden";
      cr.style.pointerEvents = "none";
    }
  }, 260);
};

// Единственный чистый синхронизатор шапки по классу .open
setInterval(() => {
  const cr = document.getElementById("chat-room");
  const sess = document.getElementById("sessions-view");
  const leftT = document.getElementById("mainLeftTitle");
  const centerCap = document.getElementById("centerProfileBtn");
  const backBtn = document.getElementById("backBtn");
  const addBtn = document.getElementById("addBtn");
  const callPill = document.getElementById("callBtnsPill");
  const hTitle = document.getElementById("headerTitle");
  const hSub = document.getElementById("headerSubtitle");
  const bNav = document.getElementById("bottom-nav");
  if (!cr || !leftT || !centerCap) return;

  const inChat = cr.classList.contains("open");
  const inSess = sess && sess.style.display === "flex";

  const hdr = document.getElementById("header"); if (hdr) hdr.classList.toggle("in-chat-header", inChat); if (inChat || inSess) {
    leftT.style.display = "none";
    centerCap.style.display = "flex";
    if (backBtn) backBtn.style.display = "flex";
    if (addBtn) addBtn.style.display = "none";
    if (bNav) bNav.style.display = "none";

    if (inChat && currentChat && currentChat !== "global") {
      if (callPill) callPill.style.display = "flex";
      const u = usersMap[currentChat] || savedContacts.find(c => c.phone === currentChat);
      const label = u ? (u.name || currentChat) : currentChat;
      if (hTitle && hTitle.innerText !== label) hTitle.innerText = label;
      if (hSub) {
        const isOnline = onlinePhones.has(currentChat);
        hSub.style.setProperty("display", "block", "important");
        hSub.innerText = isOnline ? "в сети" : "не в сети";
        hSub.style.color = isOnline ? "#3390ec" : "#8b9bb4";
      }
    } else {
      if (callPill) callPill.style.display = "none";
      if (hTitle) hTitle.innerText = inSess ? "Активные сеансы" : "Чат";
      if (hSub) hSub.style.display = "none";
    }
  } else {
    centerCap.style.display = "none";
    leftT.style.display = "block";
    if (backBtn) backBtn.style.display = "none";
    if (callPill) callPill.style.display = "none";
    if (addBtn) addBtn.style.display = "flex";
    if (bNav) bNav.style.display = "flex";
    if (document.getElementById("tab-calls")?.classList.contains("active")) leftT.innerText = "Звонки";
    else if (document.getElementById("tab-settings")?.classList.contains("active")) leftT.innerText = "Настройки";
    else leftT.innerText = "Вася";
  }
}, 700);


function copyTextToClipboard(txt) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(txt).catch(() => {});
  } else {
    const ta = document.createElement("textarea");
    ta.value = txt;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}

function copyProfileField(type) {
  if (type === "phone") {
    const phEl = document.getElementById("profPhoneNum");
    const val = phEl ? phEl.innerText.trim() : "";
    if (!val || val === "—" || val === "Скопировано ✓") return;
    copyTextToClipboard(val);
    phEl.innerText = "Скопировано ✓";
    setTimeout(() => { phEl.innerText = val; }, 1400);
  } else if (type === "username") {
    const tagEl = document.getElementById("profUserTag");
    if (!activeProfileTag || !tagEl || tagEl.innerText === "Скопировано ✓") return;
    copyTextToClipboard(activeProfileTag);
    tagEl.innerText = "Скопировано ✓";
    setTimeout(() => { tagEl.innerText = activeProfileTag; }, 1400);
  }
}


let toastTimer = null;
function showTgToast(msg = "Скопировано") {
  const toast = document.getElementById("tg-copy-toast");
  const txt = document.getElementById("tgToastText");
  if (!toast) return;
  if (txt) txt.innerText = msg;
  toast.classList.add("show");
  if (navigator.vibrate) navigator.vibrate(12);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove("show");
  }, 1800);
}

copyProfileField = function(type) {
  if (type === "phone") {
    const phEl = document.getElementById("profPhoneNum");
    const val = phEl ? phEl.innerText.trim() : "";
    if (!val || val === "—") return;
    copyTextToClipboard(val);
    showTgToast("Номер телефона скопирован");
  } else if (type === "username") {
    if (!activeProfileTag) return;
    copyTextToClipboard(activeProfileTag);
    showTgToast("Имя пользователя скопировано");
  }
};


let voicePeaks = [], audioCtxRec = null, analyserRec = null, peakInt = null, voiceRate = 1;








// === Модуль голосовых сообщений (архитектура Telegram Web K) ===
window.TgVoice = (function() {
  let rec = null, stream = null, chunks = [], peaks = [];
  let audioCtx = null, analyser = null, peakTimer = null, clockTimer = null;
  let startTs = 0, recording = false, locked = false, ptrId = null, sx = 0, sy = 0;
  let playRate = 1;

  const micBtn = document.getElementById("micBtn");
  const overlay = document.getElementById("rec-overlay");
  const lockBadge = document.getElementById("voice-lock-badge");
  const hintEl = document.getElementById("recHint");
  const lockedEl = document.getElementById("recLockedBtns");
  const timerEl = document.getElementById("recTimer");

  if (micBtn) micBtn.style.touchAction = "none";

  function stopHardware() {
    clearInterval(clockTimer);
    clearInterval(peakTimer);
    if (audioCtx) { try { audioCtx.close(); } catch (e) {} audioCtx = null; }
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
  }

  function resetView() {
    recording = false;
    locked = false; document.body.classList.remove('voice-locked');
    ptrId = null;
    if (micBtn) micBtn.classList.remove("tg-holding");
    if (overlay) overlay.style.setProperty("display", "none", "important");
    if (lockBadge) { lockBadge.style.setProperty("display", "none", "important"); lockBadge.style.transform = "translateY(0)"; }
    if (hintEl) { hintEl.style.display = "inline"; hintEl.style.transform = "translateX(0)"; }
    if (lockedEl) lockedEl.style.display = "none";
  }

  function cancel() {
    resetView();
    if (rec) {
      rec.ondataavailable = null;
      rec.onstop = null;
      try { if (rec.state !== "inactive") rec.stop(); } catch (e) {}
      rec = null;
    }
    chunks = [];
    stopHardware();
  }

  function finish() {
    if (!recording) { resetView(); return; }
    const elapsed = (Date.now() - startTs) / 1000;
    if (elapsed < 0.5) {
      cancel();
      if (typeof showTgToast === "function") showTgToast("Удерживайте для записи голосового");
      return;
    }
    const activeRec = rec;
    const dur = Math.max(1, Math.round(elapsed));
    const mime = (activeRec && activeRec.mimeType) || "audio/webm";
    const bars = [];
    if (peaks.length > 0) {
      for (let i = 0; i < 26; i++) bars.push(peaks[Math.floor((i / 26) * peaks.length)] || 6);
    }

    resetView();
    if (!activeRec) { stopHardware(); return; }

    activeRec.onstop = () => {
      const blobData = chunks.slice();
      chunks = [];
      stopHardware();
      if (!blobData.length) return;
      const reader = new FileReader();
      reader.onload = ev => {
        const payload = {
          user: username,
          phone: userPhone,
          to: currentChat,
          audio: ev.target.result,
          dur: dur,
          peaks: bars,
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
        };
        if (typeof replyToMsg !== "undefined" && replyToMsg) {
          payload.reply = { id: replyToMsg.id, author: replyToMsg.author, text: replyToMsg.text };
          if (typeof cancelReply === "function") cancelReply();
        }
        ws.send(JSON.stringify(payload));
      };
      reader.readAsDataURL(new Blob(blobData, { type: mime }));
    };

    try {
      if (activeRec.state === "recording") activeRec.stop();
      else stopHardware();
    } catch (e) { stopHardware(); }
  }

  if (micBtn) {
    micBtn.onpointerdown = async function(e) {
      if (recording || e.button > 0) return;
      e.preventDefault();
      ptrId = e.pointerId;
      try { micBtn.setPointerCapture(e.pointerId); } catch (err) {}

      sx = e.clientX;
      sy = e.clientY;
      startTs = Date.now();
      recording = true;
      locked = false; document.body.classList.remove('voice-locked');
      micBtn.classList.add("tg-holding");
      if (navigator.vibrate) navigator.vibrate(15);

      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!recording || ptrId === null) { stopHardware(); resetView(); return; }

        const mime = MediaRecorder.isTypeSupported("audio/mp4") ? "audio/mp4"
                   : MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus"
                   : "audio/webm";
        rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        chunks = [];
        peaks = [];

        try {
          audioCtx = new (window.AudioContext || window.webkitAudioContext)();
          const src = audioCtx.createMediaStreamSource(stream);
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 64;
          src.connect(analyser);
          const buf = new Uint8Array(analyser.frequencyBinCount);
          peakTimer = setInterval(() => {
            analyser.getByteFrequencyData(buf);
            let m = 0;
            for (let i = 0; i < buf.length; i++) if (buf[i] > m) m = buf[i];
            peaks.push(Math.max(5, Math.min(25, Math.round((m / 170) * 25))));
          }, 80);
        } catch (err) {}

        rec.ondataavailable = ev => { if (ev.data && ev.data.size > 0) chunks.push(ev.data); };

        if (overlay) overlay.style.setProperty("display", "flex", "important");
        if (lockBadge) { lockBadge.style.display = "flex"; lockBadge.style.transform = "translateY(0)"; }
        if (timerEl) timerEl.innerText = "0:00";

        clearInterval(clockTimer);
        clockTimer = setInterval(() => {
          if (timerEl) timerEl.innerText = fmtSec((Date.now() - startTs) / 1000);
        }, 200);

        startTs = Date.now(); if (timerEl) timerEl.innerText = "0:00"; rec.start(100);
      } catch (err) {
        resetView();
        alert("Разрешите доступ к микрофону");
      }
    };

    micBtn.onpointermove = function(e) {
      if (!recording || locked || e.pointerId !== ptrId) return;
      const dx = e.clientX - sx;
      const dy = e.clientY - sy;

      if (dx < -70) {
        if (navigator.vibrate) navigator.vibrate(25);
        cancel();
        
        return;
      }
      if (hintEl && dx < 0) hintEl.style.transform = `translateX(${dx}px)`;

      if (lockBadge && dy < 0) lockBadge.style.transform = `translateY(${Math.max(-60, dy)}px)`;
      if (dy < -58) {
        locked = true; document.body.classList.add('voice-locked');
        micBtn.classList.remove("tg-holding");
        if (navigator.vibrate) navigator.vibrate(20);
        if (lockBadge) lockBadge.style.setProperty("display", "none", "important");
        if (hintEl) hintEl.style.display = "none";
        if (lockedEl) lockedEl.style.display = "flex";
      }
    };

    micBtn.onpointerup = function(e) {
      if (e.pointerId !== ptrId) return;
      ptrId = null;
      if (recording && !locked) finish();
    };

    micBtn.onpointercancel = function(e) {
      if (e.pointerId !== ptrId) return;
      ptrId = null;
      if (recording && !locked) cancel();
    };
  }

  return { cancel, finish };
})();

window.cancelVoiceRec = () => window.TgVoice.cancel();
window.finishVoiceRec = () => window.TgVoice.finish();


// === Мультивыделение по клику, редактирование в строке ввода и реакции по удержанию ===
var selectedMsgIds = new Set();
var editingMsgId = null;
var holdTargetId = null;

function updateMultiSelectBar() {
  const bar = document.getElementById("multi-select-bar");
  const cnt = document.getElementById("multiSelectCount");
  if (!bar) return;
  if (selectedMsgIds.size > 0) {
    document.body.classList.add("selecting-mode");
    bar.style.display = "flex";
    if (cnt) cnt.innerText = "Выбрано: " + selectedMsgIds.size;
  } else {
    document.body.classList.remove("selecting-mode");
    bar.style.display = "none";
  }
}

function toggleSelectMsg(id) {
  if (selectedMsgIds.has(id)) selectedMsgIds.delete(id);
  else selectedMsgIds.add(id);
  updateMultiSelectBar();
  renderMessages();
}

function exitMultiSelect() {
  selectedMsgIds.clear();
  updateMultiSelectBar();
  renderMessages();
}

function deleteSelectedAll() {
  if (!selectedMsgIds.size) return;
  selectedMsgIds.forEach(id => {
    ws.send(JSON.stringify({ type: "delete", id: id, phone: userPhone }));
  });
  exitMultiSelect();
  if (typeof showTgToast === "function") showTgToast("Удалено у всех");
}

function openHoldMenu(id) {
  const m = allMsgs.find(x => x.id === id);
  if (!m) return;
  holdTargetId = id;
  if (navigator.vibrate) navigator.vibrate(22);
  const editBtn = document.getElementById("holdEditBtn");
  if (editBtn) {
    // Изменять можно только свои текстовые сообщения
    editBtn.style.display = (m.phone === userPhone && !m.img && !m.video && !m.audio) ? "flex" : "none";
  }
  document.getElementById("hold-msg-modal").style.display = "flex";
}

function closeHoldMenu() {
  document.getElementById("hold-msg-modal").style.display = "none";
  holdTargetId = null;
}

function sendHoldReact(emoji) {
  if (holdTargetId) {
    ws.send(JSON.stringify({ type: "react", id: holdTargetId, emoji: emoji, phone: userPhone }));
  }
  closeHoldMenu();
}

function holdReplyAction() {
  const id = holdTargetId;
  closeHoldMenu();
  if (id && typeof setReplyTo === "function") setReplyTo(id);
}

function holdEditAction() {
  const id = holdTargetId;
  closeHoldMenu();
  const m = allMsgs.find(x => x.id === id);
  if (!m) return;
  editingMsgId = m.id;
  if (typeof cancelReply === "function") cancelReply();
  document.getElementById("replyBarAuthor").innerText = "Редактирование";
  document.getElementById("replyBarText").innerText = m.text || "";
  document.getElementById("reply-bar").style.display = "flex";
  const inp = document.getElementById("messageText");
  inp.value = m.text || "";
  inp.focus();
  toggleSendMic();
}

function holdDeleteAction() {
  const id = holdTargetId;
  closeHoldMenu();
  if (id) {
    ws.send(JSON.stringify({ type: "delete", id: id, phone: userPhone }));
    if (typeof showTgToast === "function") showTgToast("Удалено у всех");
  }
}

// Расширяем cancelReply, чтобы она сбрасывала и режим редактирования
const _prevCancelReply = cancelReply;
cancelReply = function() {
  editingMsgId = null;
  if (typeof _prevCancelReply === "function") _prevCancelReply();
};

// Переопределяем sendMessage: если включено редактирование — сохраняем в строку ввода
sendMessage = async function() {
  const i = document.getElementById("messageText");
  if (!i.value.trim()) return;
  const raw = i.value;
  i.value = "";
  toggleSendMic();

  if (editingMsgId) {
    const encEdit = await e2eeEncrypt(raw, currentChat);
    ws.send(JSON.stringify({ type: "edit", id: editingMsgId, text: encEdit, phone: userPhone }));
    editingMsgId = null;
    const bar = document.getElementById("reply-bar");
    if (bar) bar.style.display = "none";
    return;
  }

  const enc = await e2eeEncrypt(raw, currentChat);
  const payload = {
    user: username,
    phone: userPhone,
    to: currentChat,
    text: enc,
    time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  };
  if (replyToMsg) {
    payload.reply = { id: replyToMsg.id, author: replyToMsg.author, text: replyToMsg.text };
    cancelReply();
  }
  ws.send(JSON.stringify(payload));
};

// Переопределяем renderMessages: тап -> выделение, зажатие (420мс) -> реакции + изменение
renderMessages = function() {
  const box = document.getElementById("messages");
  box.innerHTML = "";
  if (currentChat !== "global") {
    const info = document.createElement("div");
    info.style.cssText = "align-self:center;background:rgba(255,213,79,0.14);border:1px solid rgba(255,213,79,0.35);color:#ffe082;font-size:12px;padding:7px 14px;border-radius:10px;text-align:center;margin:4px auto 8px;max-width:88%";
    info.innerText = "Приложение использует сквозное шифрование";
    box.appendChild(info);
  }
  allMsgs.filter(d => {
    const to = d.to || "global";
    if (currentChat === "global") return to === "global";
    return (d.phone === userPhone && to === currentChat) || (d.phone === currentChat && to === userPhone);
  }).forEach(d => {
    const isMine = d.phone === userPhone;
    const isSel = selectedMsgIds.has(d.id);
    const rObj = d.reactions || {};
    const rHtml = Object.keys(rObj).length ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:5px">${Object.entries(rObj).map(([em, arr]) => `<span onclick="event.stopPropagation();ws.send(JSON.stringify({type:'react',id:'${d.id}',emoji:'${em}',phone:userPhone}))" style="background:rgba(255,255,255,0.14);padding:2px 7px;border-radius:999px;font-size:12px">${em} ${arr.length}</span>`).join("")}</div>` : "";
    const quoteHtml = d.reply ? `<div class="reply-quote" onclick="event.stopPropagation();scrollToMsg('${d.reply.id}')"><div style="font-weight:bold;color:${isMine ? '#fff' : '#3390ec'}">${d.reply.author}</div><div style="opacity:0.85;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:210px">${d.reply.text}</div></div>` : "";

    const row = document.createElement("div");
    row.className = "msg-row" + (isSel ? " selected" : "");
    row.id = "msg-node-" + d.id;

    const chk = document.createElement("div");
    chk.className = "msg-check";
    chk.innerText = isSel ? "✓" : "";

    const ind = document.createElement("div");
    ind.className = "reply-indicator";
    ind.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/></svg>';

    const wrap = document.createElement("div");
    wrap.className = "msg-swipe-wrap" + (isMine ? " mine" : "");

    const b = document.createElement("div");
    b.className = "msg" + (isMine ? " mine" : "");
    let bodyHtml = d.img ? `<img src="${d.img}">` : d.video ? `<video src="${d.video}" controls style="max-width:100%;border-radius:8px;margin-top:4px"></video>` : d.audio ? buildVoiceHtml(d) : `<div>${d.text}</div>`;
    b.innerHTML = `${quoteHtml}${bodyHtml}${rHtml}<div class="time">${d.edited ? "изм. " : ""}${d.time || ""}</div>`;

    wrap.appendChild(b);
    row.appendChild(chk);
    row.appendChild(wrap);
    row.appendChild(ind);

    let sx = 0, sy = 0, dx = 0, swiping = false, holdTimer = null, longPressed = false;

    row.addEventListener("touchstart", e => {
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      dx = 0;
      swiping = false;
      longPressed = false;
      wrap.style.transition = "none";
      holdTimer = setTimeout(() => {
        longPressed = true;
        openHoldMenu(d.id);
      }, 420);
    }, { passive: true });

    row.addEventListener("touchmove", e => {
      const cx = e.touches[0].clientX - sx, cy = e.touches[0].clientY - sy;
      if (Math.abs(cx) > 8 || Math.abs(cy) > 8) clearTimeout(holdTimer);
      if (!swiping && Math.abs(cx) > 10 && Math.abs(cx) > Math.abs(cy)) swiping = true;
      if (swiping && cx < 0 && selectedMsgIds.size === 0) {
        dx = Math.max(-75, cx);
        wrap.style.transform = `translateX(${dx}px)`;
        const prog = Math.min(1, Math.abs(dx) / 50);
        ind.style.opacity = prog;
        ind.style.transform = `translateY(-50%) scale(${0.5 + 0.5 * prog})`;
      }
    }, { passive: true });

    row.addEventListener("touchend", () => {
      clearTimeout(holdTimer);
      wrap.style.transition = "transform 0.18s ease-out";
      wrap.style.transform = "translateX(0)";
      ind.style.opacity = "0";
      ind.style.transform = "translateY(-50%) scale(0.5)";
      if (dx <= -48 && selectedMsgIds.size === 0) {
        if (navigator.vibrate) navigator.vibrate(15);
        setReplyTo(d.id);
      }
      dx = 0;
    });

    row.onclick = () => {
      if (longPressed) { longPressed = false; return; }
      toggleSelectMsg(d.id);
    };
    row.oncontextmenu = e => {
      e.preventDefault();
      openHoldMenu(d.id);
    };

    box.appendChild(row);
  });
  box.scrollTop = box.scrollHeight;
};


// === Настройки уведомлений, нативные пуши Android и рабочая скрепка ===
var notifCfg = JSON.parse(localStorage.getItem("vasya_notif_cfg") || '{"enabled":true,"sound":true,"vibro":true,"preview":true}');

function initNotifSettingsUI() {
  const e1 = document.getElementById("setNotifEnabled");
  const e2 = document.getElementById("setNotifSound");
  const e3 = document.getElementById("setNotifVibro");
  const e4 = document.getElementById("setNotifPreview");
  if (e1) e1.checked = notifCfg.enabled;
  if (e2) e2.checked = notifCfg.sound;
  if (e3) e3.checked = notifCfg.vibro;
  if (e4) e4.checked = notifCfg.preview;
}
function saveNotifSettings() {
  notifCfg.enabled = !!document.getElementById("setNotifEnabled")?.checked;
  notifCfg.sound = !!document.getElementById("setNotifSound")?.checked;
  notifCfg.vibro = !!document.getElementById("setNotifVibro")?.checked;
  notifCfg.preview = !!document.getElementById("setNotifPreview")?.checked;
  localStorage.setItem("vasya_notif_cfg", JSON.stringify(notifCfg));
  if (typeof showTgToast === "function") showTgToast("Настройки уведомлений сохранены");
}
setTimeout(initNotifSettingsUI, 400);

// Переопределяем показ входящих уведомлений с учётом настроек и нативного AndroidBridge
showIncomingNotification = function(senderName, textBody, senderPhone) {
  if (!notifCfg.enabled) return;
  if (notifCfg.sound && typeof playNotifyBeep === "function") playNotifyBeep();
  if (notifCfg.vibro && navigator.vibrate) navigator.vibrate([120, 60, 120]);
  const finalBody = notifCfg.preview ? textBody : "Новое сообщение";

  if (window.AndroidBridge && typeof window.AndroidBridge.sendNotification === "function") {
    window.AndroidBridge.sendNotification(senderName || "Вася", finalBody, notifCfg.sound, notifCfg.vibro);
  } else if ("Notification" in window && Notification.permission === "granted") {
    const n = new Notification(senderName || "Вася", { body: finalBody, tag: "vasya-" + senderPhone });
    n.onclick = () => { window.focus(); openChatRoom(senderPhone, senderName); n.close(); };
  }
};

// Рабочая кнопка скрепки (выбор фото и видео в браузере и APK)
(function bindAttachButton() {
  const btns = document.querySelectorAll("#input-area button");
  btns.forEach(b => {
    if (b.id !== "micBtn" && b.id !== "sendBtn") {
      b.onclick = e => {
        e.preventDefault();
        const inp = document.getElementById("attachMediaInput");
        if (inp) { inp.value = ""; inp.click(); }
      };
    }
  });
})();

function handleAttachFile(inp) {
  const file = inp.files && inp.files[0];
  if (!file) return;
  if (file.size > 18 * 1024 * 1024) {
    if (typeof showTgToast === "function") showTgToast("Файл слишком большой (макс. 18 МБ)");
    return;
  }
  const isVid = file.type.startsWith("video/");
  const reader = new FileReader();
  reader.onload = ev => {
    const payload = {
      user: username,
      phone: userPhone,
      to: currentChat,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    };
    if (isVid) payload.video = ev.target.result;
    else payload.img = ev.target.result;
    if (typeof replyToMsg !== "undefined" && replyToMsg) {
      payload.reply = { id: replyToMsg.id, author: replyToMsg.author, text: replyToMsg.text };
      if (typeof cancelReply === "function") cancelReply();
    }
    ws.send(JSON.stringify(payload));
    if (typeof showTgToast === "function") showTgToast(isVid ? "Видео отправлено" : "Фото отправлено");
  };
  reader.readAsDataURL(file);
}


// === Настройки чатов: размер шрифта, тема и уведомления ===
var chatStyleCfg = JSON.parse(localStorage.getItem("vasya_chat_style") || '{"fontSize":15,"theme":"classic","accent":"#3390ec","mine":"#2b5278"}');

function applyChatAppearance() {
  const root = document.documentElement.style;
  root.setProperty("--msg-font-size", (chatStyleCfg.fontSize || 15) + "px");
  root.setProperty("--accent", chatStyleCfg.accent || "#3390ec");
  root.setProperty("--msg-mine", chatStyleCfg.mine || "#2b5278");

  if (chatStyleCfg.theme === "oled") {
    root.setProperty("--bg-main", "#000000");
    root.setProperty("--bg-card", "#121212");
  } else if (chatStyleCfg.theme === "ocean") {
    root.setProperty("--bg-main", "#0b192c");
    root.setProperty("--bg-card", "#152842");
  } else {
    root.setProperty("--bg-main", "#0e1621");
    root.setProperty("--bg-card", "#17212b");
  }

  const sl = document.getElementById("chatFontSlider");
  const fv = document.getElementById("fontSizeVal");
  if (sl) sl.value = chatStyleCfg.fontSize || 15;
  if (fv) fv.innerText = (chatStyleCfg.fontSize || 15) + " px";

  ["classic", "oled", "ocean"].forEach(t => {
    const btn = document.getElementById("theme-" + t);
    if (btn) btn.style.borderColor = (chatStyleCfg.theme === t) ? (chatStyleCfg.accent || "#3390ec") : "transparent";
  });
}

function updateChatFontSize(val) {
  chatStyleCfg.fontSize = parseInt(val, 10) || 15;
  localStorage.setItem("vasya_chat_style", JSON.stringify(chatStyleCfg));
  applyChatAppearance();
}

function setChatTheme(themeName) {
  chatStyleCfg.theme = themeName;
  localStorage.setItem("vasya_chat_style", JSON.stringify(chatStyleCfg));
  applyChatAppearance();
}

function setChatAccent(accentHex, mineHex) {
  chatStyleCfg.accent = accentHex;
  chatStyleCfg.mine = mineHex;
  localStorage.setItem("vasya_chat_style", JSON.stringify(chatStyleCfg));
  applyChatAppearance();
}

function openChatSettings() {
  applyChatAppearance();
  if (typeof initNotifSettingsUI === "function") initNotifSettingsUI();
  document.getElementById("chat-settings-view").style.display = "flex";
}

function closeChatSettings() {
  document.getElementById("chat-settings-view").style.display = "none";
}

applyChatAppearance();
