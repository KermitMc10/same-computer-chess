import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || '0.0.0.0';
const sessions = new Map();
const rooms = new Map();
const queue = [];
const values = { K:0, Q:9, R:5, B:3, N:3, P:1 };

const file = sq => sq % 8, rank = sq => Math.floor(sq / 8);
const valid = (f,r) => f >= 0 && f < 8 && r >= 0 && r < 8;
const sqAt = (f,r) => r * 8 + f;
const colorOf = p => p ? p[0] : null;
function freshGame(whiteId, blackId) {
  const board = Array(64).fill(null), back = ['R','N','B','Q','K','B','N','R'];
  for (let f=0; f<8; f++) { board[f]='b'+back[f]; board[8+f]='bP'; board[48+f]='wP'; board[56+f]='w'+back[f]; }
  const g = {board,turn:'w',rights:{wK:true,wQ:true,bK:true,bQ:true},ep:null,half:0,full:1,history:[],last:null,moves:[],positionCounts:{},finished:false,result:null,detail:'',whiteId,blackId};
  g.positionCounts[positionKey(g)] = 1;
  return g;
}
function attacked(board,target,by) {
  const tf=file(target), tr=rank(target);
  for (const df of [-1,1]) { const r=tr+(by==='w'?1:-1); if(valid(tf+df,r)&&board[sqAt(tf+df,r)]===by+'P') return true; }
  for (const [df,dr] of [[1,2],[2,1],[2,-1],[1,-2],[-1,-2],[-2,-1],[-2,1],[-1,2]]) { const f=tf+df,r=tr+dr; if(valid(f,r)&&board[sqAt(f,r)]===by+'N') return true; }
  for (const [df,dr] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]) { let f=tf+df,r=tr+dr,d=1; while(valid(f,r)){ const p=board[sqAt(f,r)]; if(p){ if(colorOf(p)===by&&(p[1]==='Q'||(p[1]==='R'&&(df===0||dr===0))||(p[1]==='B'&&df!==0&&dr!==0)||(p[1]==='K'&&d===1)))return true; break; } f+=df;r+=dr;d++; } }
  return false;
}
const kingSquare = (board,c) => board.indexOf(c+'K');
const inCheck = (board,c) => { const k=kingSquare(board,c); return k>=0&&attacked(board,k,c==='w'?'b':'w'); };
function pseudoMoves(g,from) {
  const p=g.board[from]; if(!p)return[]; const c=p[0],type=p[1],f=file(from),r=rank(from),out=[];
  const put=(to,extra={})=>{if(to!==from&&(!g.board[to]||colorOf(g.board[to])!==c))out.push({from,to,...extra});};
  if(type==='P'){
    const dir=c==='w'?-1:1,start=c==='w'?6:1,last=c==='w'?0:7,one=sqAt(f,r+dir);
    if(valid(f,r+dir)&&!g.board[one]){put(one,{promotion:rank(one)===last});const two=sqAt(f,r+2*dir);if(r===start&&!g.board[two])put(two,{double:true});}
    for(const df of [-1,1])if(valid(f+df,r+dir)){const to=sqAt(f+df,r+dir);if(colorOf(g.board[to])&&colorOf(g.board[to])!==c)put(to,{promotion:rank(to)===last});else if(to===g.ep)put(to,{enPassant:true});}
  } else if(type==='N'){
    for(const [df,dr] of [[1,2],[2,1],[2,-1],[1,-2],[-1,-2],[-2,-1],[-2,1],[-1,2]])if(valid(f+df,r+dr))put(sqAt(f+df,r+dr));
  } else if(type==='K'){
    for(let df=-1;df<=1;df++)for(let dr=-1;dr<=1;dr++)if((df||dr)&&valid(f+df,r+dr))put(sqAt(f+df,r+dr));
    const home=c==='w'?60:4,enemy=c==='w'?'b':'w';
    if(from===home&&!inCheck(g.board,c)){
      if(g.rights[c+'K']&&!g.board[home+1]&&!g.board[home+2]&&g.board[home+3]===c+'R'&&!attacked(g.board,home+1,enemy)&&!attacked(g.board,home+2,enemy))out.push({from,to:home+2,castle:'K'});
      if(g.rights[c+'Q']&&!g.board[home-1]&&!g.board[home-2]&&!g.board[home-3]&&g.board[home-4]===c+'R'&&!attacked(g.board,home-1,enemy)&&!attacked(g.board,home-2,enemy))out.push({from,to:home-2,castle:'Q'});
    }
  } else {
    const dirs=type==='R'?[[1,0],[-1,0],[0,1],[0,-1]]:type==='B'?[[1,1],[1,-1],[-1,1],[-1,-1]]:[[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
    for(const [df,dr]of dirs){let x=f+df,y=r+dr;while(valid(x,y)){const to=sqAt(x,y);if(!g.board[to])out.push({from,to});else{if(colorOf(g.board[to])!==c)out.push({from,to});break;}x+=df;y+=dr;}}
  }
  return out;
}
function applyMove(g,m,promote='Q') {
  const b=g.board.slice(),p=b[m.from],c=p[0],captured=m.enPassant?b[m.to+(c==='w'?8:-8)]:b[m.to]; b[m.from]=null;
  if(m.enPassant)b[m.to+(c==='w'?8:-8)]=null;
  b[m.to]=m.promotion?c+promote:p;
  if(m.castle){const home=c==='w'?56:0,rf=home+(m.castle==='K'?7:0),rt=home+(m.castle==='K'?5:3);b[rt]=b[rf];b[rf]=null;}
  const rights={...g.rights}; if(p==='wK'){rights.wK=false;rights.wQ=false;} if(p==='bK'){rights.bK=false;rights.bQ=false;}
  for(const [sq,c0,side] of [[56,'w','Q'],[63,'w','K'],[0,'b','Q'],[7,'b','K']])if(m.from===sq||(m.to===sq&&captured===c0+'R'))rights[c0+side]=false;
  return {...g,board:b,turn:c==='w'?'b':'w',rights,ep:m.double?sqAt(file(m.from),rank(m.from)+(c==='w'?-1:1)):null,half:p[1]==='P'||captured?0:g.half+1,full:g.full+(c==='b'?1:0),last:{from:m.from,to:m.to},captured};
}
function legalMoves(g,from){return pseudoMoves(g,from).filter(m=>!inCheck(applyMove(g,m).board,g.turn));}
function allLegal(g,c=g.turn){const out=[];for(let i=0;i<64;i++)if(colorOf(g.board[i])===c)out.push(...legalMoves(g,i));return out;}
function positionKey(g){return g.board.map(p=>p||'--').join('')+'|'+g.turn+'|'+Object.keys(g.rights).filter(k=>g.rights[k]).sort().join('')+'|'+(g.ep===null?'-':g.ep);}
function insufficient(g){const non=g.board.map((p,i)=>p?{p,i}:null).filter(x=>x&&x.p[1]!=='K');if(!non.length)return true;if(non.some(x=>['P','R','Q'].includes(x.p[1])))return false;if(non.length===1)return true;if(non.every(x=>x.p[1]==='B'))return non.every(x=>((file(x.i)+rank(x.i))%2)===(file(non[0].i)+rank(non[0].i))%2);if(non.length===2&&non.every(x=>x.p[1]==='N'))return (non[0].p[0]===non[1].p[0]&&g.board.every(p=>!p||p[1]==='K'))||(!g.board.some(p=>p&&p[1]==='N'&&p[0]!==non[0].p[0]));return false;}
function san(before,m,after,promotion){
  const p=before.board[m.from],capture=Boolean(m.enPassant||before.board[m.to]); let s;
  if(m.castle)s=m.castle==='K'?'O-O':'O-O-O';
  else{s=p[1]==='P'?(capture?'abcdefgh'[file(m.from)]:''):p[1];if(p[1]!=='P'){const peers=allLegal(before).filter(x=>x.to===m.to&&x.from!==m.from&&before.board[x.from][1]===p[1]);if(peers.length){const sameFile=peers.some(x=>file(x.from)===file(m.from)),sameRank=peers.some(x=>rank(x.from)===rank(m.from));s+=(sameFile&&sameRank?'abcdefgh'[file(m.from)]:sameFile?'':sameRank?String(8-rank(m.from)):'abcdefgh'[file(m.from)]);}}s+=(capture?'x':'')+'abcdefgh'[file(m.to)]+(8-rank(m.to));if(m.promotion)s+='='+promotion;}
  if(inCheck(after.board,after.turn))s+=allLegal(after).length?' +':' #';return s;
}
function adjudicate(g){const moves=allLegal(g),check=inCheck(g.board,g.turn);if(!moves.length){g.finished=true;g.result=check?(g.turn==='w'?'b':'w'):'draw';g.detail=check?'Checkmate. A lovely finish to the game.':'Stalemate. The game ends in a draw.';return;}if(insufficient(g)){g.finished=true;g.result='draw';g.detail='There isn’t enough material left to force checkmate. Draw.';return;}if(g.half>=100){g.finished=true;g.result='draw';g.detail='The fifty-move rule: no pawn move or capture in the last fifty moves. Draw.';return;}const key=positionKey(g);g.positionCounts[key]=(g.positionCounts[key]||0)+1;if(g.positionCounts[key]>=3){g.finished=true;g.result='draw';g.detail='The same position occurred three times. Draw by repetition.';}}
function cleanProfile(p){return{id:String(p?.id||''),name:String(p?.name||'Player').slice(0,24),avatar:String(p?.avatar||'♟').slice(0,8),wins:Number(p?.wins)||0,matches:Number(p?.matches)||0};}

function sessionFor(req){const token=(req.headers.authorization||'').replace(/^Bearer\s+/i,'');return sessions.get(token)||null;}
function emit(session,type,data={}){if(!session)return;session.seq++;session.events.push({seq:session.seq,type,...data});if(session.events.length>100)session.events.splice(0,session.events.length-100);}
function profileFor(room,side){return room.players[side]?.profile||null;}
function sideFor(room,session){return room.players.w?.token===session.token?'w':room.players.b?.token===session.token?'b':null;}
function roomForSession(session){return session.roomId?rooms.get(session.roomId)||null:null;}
function profileBusy(profileId){for(const room of rooms.values())if(['active','waiting'].includes(room.status)&&['w','b'].some(side=>room.players[side]?.profile.id===profileId))return true;return false;}
function snapshot(room,session){
  const side=sideFor(room,session); if(!side)throw new Error('You are not a participant in this match.');
  return {id:room.id,status:room.status,type:room.type,side,players:{w:profileFor(room,'w'),b:profileFor(room,'b')},game:room.game,connection:{w:Boolean(room.players.w.disconnectedAt),b:Boolean(room.players.b.disconnectedAt)},winner:room.game.result};
}
function publish(room,type='update') { for(const side of ['w','b']){const p=room.players[side];if(p?.token)emit(sessions.get(p.token),type,{roomId:room.id});} }
function clearSessionRoom(room){for(const side of ['w','b']){const p=room.players[side],s=p&&sessions.get(p.token);if(s&&s.roomId===room.id){if(room.status==='finished')s.lastRoomId=room.id;s.roomId=null;s.mode=null;}}}
function expireRoom(room,result,detail){if(room.game.finished)return;room.game.finished=true;room.game.result=result;room.game.detail=detail;room.status='finished';room.finishedAt=Date.now();publish(room,'finished');clearSessionRoom(room);}
function sweep(){
  const now=Date.now();
  for(const room of rooms.values()){
    if(room.status!=='active')continue;
    for(const side of ['w','b']){const p=room.players[side],s=sessions.get(p.token);if(!s)continue;const silent=now-s.lastSeen>12000;
      if(silent&&!p.disconnectedAt){p.disconnectedAt=now;emit(sessions.get(room.players[side==='w'?'b':'w'].token),'disconnect',{roomId:room.id,side});}
      if(!silent&&p.disconnectedAt){p.disconnectedAt=null;emit(s,'reconnected',{roomId:room.id,side});}
      if(p.disconnectedAt&&now-p.disconnectedAt>60000){expireRoom(room,side==='w'?'b':'w',`${profileFor(room,side)?.name||'Opponent'} disconnected and did not reconnect.`);break;}
    }
  }
  for(const [id,room] of rooms)if(room.status==='waiting'&&room.type==='invite'&&now-room.createdAt>15*60_000){room.status='expired';const s=sessions.get(room.players.w.token);if(s?.roomId===id)s.roomId=null;emit(s,'invite-expired',{roomId:id});}
}
function fail(res,status,message){res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify({error:message}));}
function send(res,status,value){res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(value));}
async function body(req){let raw='';for await(const part of req){raw+=part;if(raw.length>32768)throw new Error('Request is too large.');}return raw?JSON.parse(raw):{};}
function getSession(req,res){const s=sessionFor(req);if(!s){fail(res,401,'Online session expired. Reconnect and try again.');return null;}s.lastSeen=Date.now();s.disconnectedAt=null;sweep();return s;}
function createRoom(type,wProfile,bProfile,wSession,bSession=null){
  const id=randomUUID(),room={id,type,status:bSession?'active':'waiting',createdAt:Date.now(),players:{w:{token:wSession.token,profile:wProfile,disconnectedAt:null},b:bSession?{token:bSession.token,profile:bProfile,disconnectedAt:null}:null},game:freshGame(wProfile.id,bProfile?.id||'')};
  rooms.set(id,room);wSession.roomId=id;wSession.mode=type;if(bSession){bSession.roomId=id;bSession.mode=type;publish(room,'matched');}return room;
}
function applyAuthoritativeMove(room,session,input){
  if(room.status!=='active'||room.game.finished)throw Object.assign(new Error('This match is no longer active.'),{status:409});
  const side=sideFor(room,session);if(!side)throw Object.assign(new Error('You are not in this match.'),{status:403});
  if(room.game.turn!==side)throw Object.assign(new Error('It is not your turn.'),{status:409});
  const from=Number(input.from),to=Number(input.to),promotion=String(input.promotion||'Q').toUpperCase();
  if(!Number.isInteger(from)||from<0||from>63||!Number.isInteger(to)||to<0||to>63)throw Object.assign(new Error('Invalid square.'),{status:400});
  const move=legalMoves(room.game,from).find(m=>m.to===to);if(!move)throw Object.assign(new Error('That move is not legal.'),{status:409});
  if(move.promotion&&!['Q','R','B','N'].includes(promotion))throw Object.assign(new Error('Choose a valid promotion piece.'),{status:400});
  const before=room.game,after=applyMove(before,move,promotion);after.moves=before.moves.concat(san(before,move,after,promotion));after.positionCounts={...before.positionCounts};after.positionCounts[positionKey(after)]=(after.positionCounts[positionKey(after)]||0);room.game=after;adjudicate(after);
  if(after.finished){room.status='finished';room.finishedAt=Date.now();publish(room,'finished');clearSessionRoom(room);}else publish(room,'move');
  return room;
}

const server=http.createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost');
    if(url.pathname.startsWith('/api/')){
      if(req.method==='POST'&&url.pathname==='/api/session'){
        let s=sessionFor(req);if(s){s.lastSeen=Date.now();sweep();send(res,200,{ok:true,roomId:s.roomId,mode:s.mode,lastRoomId:s.lastRoomId||null,token:s.token,seq:s.seq});return;}
        const token=randomBytes(32).toString('base64url');s={token,lastSeen:Date.now(),seq:0,events:[],roomId:null,mode:null,lastRoomId:null};sessions.set(token,s);send(res,201,{ok:true,token,seq:0,lastRoomId:null});return;
      }
      if(req.method==='GET'&&url.pathname.startsWith('/api/invites/')){
        const id=url.pathname.split('/').pop(),room=rooms.get(id);if(!room||room.type!=='invite'||room.status!=='waiting'){fail(res,404,'This invitation is no longer available.');return;}
        send(res,200,{id:room.id,inviter:profileFor(room,'w')});return;
      }
      const session=getSession(req,res);if(!session)return;
      if(req.method==='GET'&&url.pathname==='/api/poll'){
        const since=Number(url.searchParams.get('since')||0),events=session.events.filter(e=>e.seq>since);send(res,200,{seq:session.seq,events,roomId:session.roomId,mode:session.mode});return;
      }
      if(req.method==='GET'&&url.pathname==='/api/room'){
        const room=rooms.get(url.searchParams.get('id'));if(!room){fail(res,404,'Match not found.');return;}try{send(res,200,snapshot(room,session));}catch(e){fail(res,403,e.message);}return;
      }
      if(req.method==='POST'&&url.pathname==='/api/random'){
        const input=await body(req),profile=cleanProfile(input.profile);if(!profile.id){fail(res,400,'Choose a saved player profile first.');return;}
        if(session.roomId){const existing=rooms.get(session.roomId);if(existing?.status==='active'){fail(res,409,'This browser is already in an active match.');return;}if(existing?.status==='waiting'){send(res,200,{status:'waiting'});return;}}
        if(profileBusy(profile.id)){fail(res,409,'This player profile is already waiting for or playing a match.');return;}
        if(queue.some(item=>item.profile.id===profile.id&&item.token!==session.token)){fail(res,409,'This player profile is already searching on another device.');return;}
        let matchIndex=-1;
        for(let i=0;i<queue.length;i++){const candidate=queue[i],other=sessions.get(candidate.token);if(candidate.token===session.token){candidate.profile=profile;send(res,200,{status:'waiting'});return;}if(!other||other.roomId){queue.splice(i--,1);continue;}if(candidate.profile.id===profile.id)continue;matchIndex=i;break;}
        if(matchIndex>=0){const waiting=queue.splice(matchIndex,1)[0],other=sessions.get(waiting.token);if(!other||other.roomId){queue.push({token:session.token,profile,createdAt:Date.now()});send(res,200,{status:'waiting'});return;}const room=createRoom('random',waiting.profile,profile,other,session);send(res,200,{status:'matched',room:snapshot(room,session)});return;}
        queue.push({token:session.token,profile,createdAt:Date.now()});session.mode='random';send(res,200,{status:'waiting'});return;
      }
      if(req.method==='POST'&&url.pathname==='/api/invites'){
        const input=await body(req),profile=cleanProfile(input.profile);if(!profile.id){fail(res,400,'Choose a saved player profile first.');return;}
        if(session.roomId){fail(res,409,'This browser is already in a match or invitation.');return;}
        if(profileBusy(profile.id)){fail(res,409,'This player profile is already waiting for or playing a match.');return;}
        const room=createRoom('invite',profile,null,session);send(res,201,{id:room.id});return;
      }
      if(req.method==='POST'&&url.pathname.startsWith('/api/invites/')&&url.pathname.endsWith('/accept')){
        const input=await body(req),profile=cleanProfile(input.profile),id=url.pathname.split('/')[3],room=rooms.get(id);if(!profile.id){fail(res,400,'Choose one of your saved profiles.');return;}
        if(!room||room.type!=='invite'||room.status!=='waiting'){fail(res,404,'This invitation is no longer available.');return;}
        if(room.players.w.token===session.token||room.players.w.profile.id===profile.id){fail(res,409,'Choose a different player and device to join this invitation.');return;}
        if(session.roomId){fail(res,409,'This browser is already in another match.');return;}
        if(profileBusy(profile.id)){fail(res,409,'This player profile is already waiting for or playing a match.');return;}
        const inviter=profileFor(room,'w'),inviterSession=sessions.get(room.players.w.token);if(!inviterSession||Date.now()-inviterSession.lastSeen>12000){fail(res,409,'The host is disconnected. Ask them to create a new invitation.');return;}
        room.players.b={token:session.token,profile,disconnectedAt:null};room.status='active';room.game=freshGame(inviter.id,profile.id);session.roomId=room.id;session.mode='invite';publish(room,'matched');send(res,200,snapshot(room,session));return;
      }
      if(req.method==='POST'&&url.pathname==='/api/cancel'){
        const input=await body(req),room=roomForSession(session);
        if(!room){for(let i=queue.length-1;i>=0;i--)if(queue[i].token===session.token)queue.splice(i,1);session.mode=null;send(res,200,{ok:true});return;}
        if(room.status==='waiting'){room.status='cancelled';clearSessionRoom(room);emit(sessions.get(room.players.w.token),'invite-cancelled',{roomId:room.id});session.mode=null;send(res,200,{ok:true});return;}
        if(room.status==='active'){const side=sideFor(room,session);room.players[side].disconnectedAt=Date.now();emit(sessions.get(room.players[side==='w'?'b':'w'].token),'disconnect',{roomId:room.id,side,reason:input.reason||'left'});session.roomId=room.id;send(res,200,{ok:true,graceSeconds:60});return;}
        send(res,200,{ok:true});return;
      }
      if(req.method==='POST'&&url.pathname==='/api/move'){
        const input=await body(req),room=rooms.get(String(input.roomId));if(!room){fail(res,404,'Match not found.');return;}
        try{applyAuthoritativeMove(room,session,input);send(res,200,snapshot(room,session));}catch(e){fail(res,e.status||409,e.message);}return;
      }
      if(req.method==='POST'&&url.pathname==='/api/restart'){
        const input=await body(req),room=rooms.get(String(input.roomId));if(!room||room.status!=='active'){fail(res,404,'Active match not found.');return;}if(!sideFor(room,session)){fail(res,403,'You are not in this match.');return;}
        room.game=freshGame(profileFor(room,'w').id,profileFor(room,'b').id);room.status='active';room.players.w.disconnectedAt=null;room.players.b.disconnectedAt=null;publish(room,'restart');send(res,200,snapshot(room,session));return;
      }
      fail(res,404,'Unknown online endpoint.');return;
    }
    if(req.method==='GET'&&url.pathname==='/healthz'){
      send(res,200,{ok:true,service:'same-computer-chess'});return;
    }
    if(req.method!=='GET'&&req.method!=='HEAD'){fail(res,405,'Method not allowed.');return;}
    let pathname=decodeURIComponent(url.pathname);if(pathname==='/')pathname='/index.html';const filename=path.resolve(root,'.'+pathname);if(!filename.startsWith(root+path.sep)&&filename!==root){fail(res,403,'Forbidden.');return;}
    if(!fs.existsSync(filename)||!fs.statSync(filename).isFile()){fail(res,404,'Not found.');return;}
    const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.wasm':'application/wasm','.txt':'text/plain; charset=utf-8'};
    res.writeHead(200,{'content-type':types[path.extname(filename)]||'application/octet-stream','cache-control':'no-cache'});if(req.method==='HEAD'){res.end();return;}fs.createReadStream(filename).pipe(res);
  }catch(e){if(!res.headersSent)fail(res,400,e instanceof SyntaxError?'Invalid JSON request.':e.message);else res.destroy();}
});
server.listen(port,host,()=>console.log(`Same Computer Chess listening on http://${host}:${port}`));
