const express=require('express'),http=require('http'),{Server}=require('socket.io'),crypto=require('crypto');
const app=express(),srv=http.createServer(app),io=new Server(srv,{pingInterval:4000,pingTimeout:6000});
app.use(express.static(__dirname+'/public'));
const ice=[{urls:'stun:stun.l.google.com:19302'}];
if(process.env.TURN_URL)ice.push({urls:process.env.TURN_URL,username:process.env.TURN_USER,credential:process.env.TURN_PASS});
const rooms={};
const sectors=r=>Math.max(4,r.players.length);
const HOME=r=>13*sectors(r)+4;
const cell=(r,i,p)=>(r.players[i].seat*13+p)%(13*sectors(r));
function moves(r){
  const me=r.players[r.turn];
  return me.t.map((p,k)=>(p<0?r.dice===6:p+r.dice<=HOME(r))?k:-1).filter(k=>k>=0);
}
function send(r){
  io.to(r.code).emit('state',{code:r.code,host:r.players.find(p=>p.on)?.id,over:!!r.over,cuts:r.cuts||0,homes:r.homes||0,started:r.started,turn:r.turn,dice:r.dice,rolled:r.rolled,winners:r.winners,msg:r.msg,sectors:sectors(r),
    rolls:r.rolls||0,by:r.by,face:r.face,moves:r.rolled?moves(r):[],players:r.players.map(({id,name,seat,t,on})=>({id,name,seat,t,on}))});
}
const pics=r=>io.to(r.code).emit('photos',r.players.map(p=>p.photo||''));
function next(r){
  r.rolled=false;r.sixes=0;
  for(let n=0;n<r.players.length;n++){
    r.turn=(r.turn+1)%r.players.length;
    if(r.players[r.turn].on&&!r.winners.includes(r.turn))break;
  }
}
function roll(r){
  r.dice=crypto.randomInt(1,7);r.rolled=true;r.rolls=(r.rolls||0)+1;r.by=r.players[r.turn].seat;r.face=r.dice;
  const name=r.players[r.turn].name;r.msg=`${name} পেলেন ${r.dice}`;
  r.sixes=r.dice===6?r.sixes+1:0;
  if(r.sixes===3){r.msg=`${name}: পরপর তিনটি ছয়, চাল বাতিল`;next(r);}
  else if(!moves(r).length){r.msg+=', কোনো চাল নেই';if(r.dice===6)r.rolled=false;else next(r);}
}
function move(r,k){
  if(!moves(r).includes(k))return;
  const i=r.turn,me=r.players[i],L=13*sectors(r);
  me.t[k]=me.t[k]<0?0:me.t[k]+r.dice;
  let bonus=r.dice===6;const p=me.t[k];
  if(p<L-1){
    const c=cell(r,i,p);
    if(c%13!==0&&c%13!==8)r.players.forEach((o,j)=>{
      if(j!==i&&o.on)o.t.forEach((q,x)=>{if(q>=0&&q<L-1&&cell(r,j,q)===c){o.t[x]=-1;bonus=true;r.cuts=(r.cuts||0)+1;r.msg=`${me.name} কাটলেন ${o.name}-এর গুটি`;}});
    });
  }
  if(p===HOME(r)){bonus=true;r.homes=(r.homes||0)+1;}
  if(me.t.every(q=>q===HOME(r))){
    r.winners.push(i);r.msg=`${me.name} ${r.winners.length} নম্বর হলেন`;bonus=false;
    if(r.players.filter((o,j)=>o.on&&!r.winners.includes(j)).length<=1){r.over=true;r.msg='খেলা শেষ';r.rolled=false;return;}
  }
  if(bonus)r.rolled=false;else next(r);
}
io.on('connection',s=>{
  let r,me;
  s.emit('ice',ice);
  s.on('join',({code,name,token,photo}={},ack)=>{
    if(typeof ack!=='function'||r)return;
    code=String(code||'').toUpperCase().slice(0,8)||crypto.randomBytes(3).toString('hex').toUpperCase();
    const room=rooms[code]||(rooms[code]={code,players:[],started:false,turn:0,winners:[],sixes:0,msg:''});
    let p=room.players.find(x=>x.token===token);
    if(!p){
      if(room.started)return ack({error:'খেলা শুরু হয়ে গেছে'});
      if(room.players.length>=10)return ack({error:'রুমে ১০ জন পূর্ণ'});
      p={token,name:String(name||'খেলোয়াড়').slice(0,14),t:[-1,-1,-1,-1],seat:room.players.length};
      room.players.push(p);
    }
    if(typeof photo==='string'&&photo.startsWith('data:image/jpeg;base64,')&&photo.length<30000)p.photo=photo;
    const back=p.on===false;r=room;me=p;me.id=s.id;me.on=true;
    if(back)r.msg=`${me.name} ফিরে এসেছেন`;
    if(r.started&&!r.over&&!r.players[r.turn].on)next(r);s.join(code);ack({code});pics(r);send(r);
  });
  const myTurn=()=>r&&r.started&&!r.over&&r.players[r.turn]===me&&me.id===s.id;
  s.on('start',()=>{if(r&&r.players[0]===me&&r.players.length>1&&!r.started){r.started=true;r.msg='খেলা শুরু';send(r);}});
  s.on('roll',()=>{if(myTurn()&&!r.rolled){roll(r);send(r);}});
  s.on('move',k=>{if(myTurn()&&r.rolled){move(r,k);send(r);}});
  s.on('skip',()=>{if(r&&r.started&&!r.over&&r.players[0]===me&&!r.players[r.turn].on){next(r);send(r);}});
  // voice: শুধু সংযোগের তথ্য আদান-প্রদান; শব্দ সরাসরি ফোন থেকে ফোনে যায়
  s.on('restart',()=>{
    if(!r||!r.over||r.players.find(p=>p.on)!==me)return;
    r.players=r.players.filter(p=>p.on);r.players.forEach((p,i)=>{p.seat=i;p.t=[-1,-1,-1,-1];});
    Object.assign(r,{started:false,over:false,rolled:false,turn:0,winners:[],sixes:0,msg:'নতুন খেলা'});pics(r);send(r);
  });
  const voice=()=>r.code+':voice';
  s.on('voice-join',async ack=>{
    if(!r||typeof ack!=='function')return;
    const peers=(await io.in(voice()).allSockets());s.join(voice());
    ack([...peers].filter(id=>id!==s.id));
  });
  s.on('signal',({to,data}={})=>{if(r&&io.sockets.adapter.rooms.get(voice())?.has(to))io.to(to).emit('signal',{from:s.id,data});});
  s.on('disconnect',()=>{
    if(!r||me.id!==s.id)return;
    io.to(voice()).emit('voice-left',s.id);me.on=false;r.msg=`${me.name} আড্ডা ছেড়েছেন`;
    if(r.started&&!r.over&&r.players[r.turn]===me)next(r);
    if(!r.started){r.players=r.players.filter(p=>p!==me);r.players.forEach((p,i)=>p.seat=i);pics(r);}
    if(!r.players.some(p=>p.on)){const code=r.code,old=r;setTimeout(()=>{if(rooms[code]===old&&!old.players.some(p=>p.on))delete rooms[code];},600000);}
    send(r);
  });
});
srv.listen(process.env.PORT||3000,()=>console.log('http://localhost:'+(process.env.PORT||3000)));
