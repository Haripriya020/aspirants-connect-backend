// Aspirants Connect backend v2 - PostgreSQL if DATABASE_URL, else JSON. Real-time via WebSocket.
const http=require('http'),fs=require('fs'),crypto=require('crypto');
const PORT=process.env.PORT||3000, ADMIN_KEY=process.env.ADMIN_KEY||'Aspirants@2026';
let pg=null;
if(process.env.DATABASE_URL){
  try{const {Pool}=require('pg');
    pg=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
    pg.query("CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT,phone TEXT UNIQUE,pass TEXT,exam TEXT,plan TEXT,at BIGINT);CREATE TABLE IF NOT EXISTS posts(id TEXT PRIMARY KEY,user_id TEXT,name TEXT,text TEXT,likes INT DEFAULT 0,at BIGINT);CREATE TABLE IF NOT EXISTS stories(id TEXT PRIMARY KEY,name TEXT,text TEXT,at BIGINT);CREATE TABLE IF NOT EXISTS friends(a TEXT,b TEXT,status TEXT,PRIMARY KEY(a,b));CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,from_id TEXT,to_id TEXT,text TEXT,at BIGINT);ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT;ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_code TEXT;ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_exp BIGINT;CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY,user_id TEXT,text TEXT,at BIGINT,seen INT DEFAULT 0);CREATE TABLE IF NOT EXISTS exam_premium(user_id TEXT,exam TEXT,plan TEXT,until BIGINT,PRIMARY KEY(user_id,exam));CREATE TABLE IF NOT EXISTS communities(id TEXT PRIMARY KEY,name TEXT,owner TEXT,owner_name TEXT,at BIGINT);CREATE TABLE IF NOT EXISTS blocks(a TEXT,b TEXT,PRIMARY KEY(a,b));CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY,from_id TEXT,about TEXT,reason TEXT,at BIGINT);CREATE TABLE IF NOT EXISTS group_messages(id TEXT PRIMARY KEY,exam TEXT,from_id TEXT,name TEXT,text TEXT,at BIGINT);")
      .then(()=>console.log('PostgreSQL ready')).catch(e=>console.log('PG error',e.message));
  }catch(e){console.log('pg missing',e.message);pg=null}
}
let db={users:[],posts:[],stories:[],friends:[],messages:[],stats:{installs:0,opens:0,signups:0}};
try{db=Object.assign(db,JSON.parse(fs.readFileSync('data.json')))}catch(e){}
const save=()=>{if(!pg)try{fs.writeFileSync('data.json',JSON.stringify(db))}catch(e){}};
const hash=p=>crypto.scryptSync(p,'ac-salt',32).toString('hex');
const token=u=>Buffer.from(JSON.stringify({id:u.id,exp:Date.now()+30*864e5})).toString('base64');
function auth(req){try{const t=(req.headers.authorization||'').replace('Bearer ','');
  const d=JSON.parse(Buffer.from(t,'base64').toString());return d.exp<Date.now()?null:d.id}catch(e){return null}}
function send(res,code,obj){res.writeHead(code,{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type,Authorization','Access-Control-Allow-Methods':'GET,POST,DELETE,OPTIONS'});res.end(JSON.stringify(obj))}
const pub=u=>({id:u.id,name:u.name,exam:u.exam,plan:u.plan});
async function q(sql,params){const r=await pg.query(sql,params);return r.rows}
let clients={};
function push(uid,obj){const c=clients[uid];if(c&&c.readyState===1)c.send(JSON.stringify(obj))}
function broadcast(obj){Object.values(clients).forEach(c=>{if(c.readyState===1)c.send(JSON.stringify(obj))})}
const server=http.createServer((req,res)=>{
 if(req.method==='OPTIONS'){send(res,200,{});return}
 let body='';req.on('data',c=>body+=c);req.on('end',async()=>{
  let d={};try{d=JSON.parse(body||'{}')}catch(e){}
  const url=req.url.split('?')[0],me=auth(req);
  try{
  if(url==='/health')return send(res,200,{ok:true,app:'Aspirants Connect',db:pg?'postgresql':'json',users:pg?Number((await q('SELECT COUNT(*) c FROM users'))[0].c):db.users.length});
  if(url==='/track'){db.stats[d.type==='install'?'installs':'opens']++;save();return send(res,200,{ok:true})}
  if(url==='/register'){
    const u={id:Date.now()+'',name:d.name,phone:d.phone,email:(d.email||'').toLowerCase(),pass:hash(d.password||''),exam:d.exam||'UPSC CSE',plan:'free',at:Date.now()};
    if(pg){if((await q('SELECT id FROM users WHERE phone=$1',[d.phone])).length)return send(res,400,{error:'Already registered. Login pannunga.'});
      await q('INSERT INTO users(id,name,phone,pass,exam,plan,at,email) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[u.id,u.name,u.phone,u.pass,u.exam,u.plan,u.at,u.email]);
    }else{if(db.users.find(x=>x.phone===d.phone))return send(res,400,{error:'Already registered. Login pannunga.'});
      db.users.push(u);db.stats.signups++;save()}
    if(pg){try{const same=await q('SELECT id FROM users WHERE exam=$1 AND id<>$2',[u.exam,u.id]);
      for(const s of same){await q('INSERT INTO notifications VALUES($1,$2,$3,$4,0)',[Date.now()+''+s.id,s.id,u.name+' joined '+u.exam+' 🎓 Send friend request?',Date.now()]);
        push(s.id,{type:'new_aspirant',name:u.name,exam:u.exam,id:u.id})}}catch(e){}}
    else db.users.filter(x=>x.exam===u.exam&&x.id!==u.id).forEach(x=>push(x.id,{type:'new_aspirant',name:u.name,exam:u.exam,id:u.id}));
    return send(res,200,{token:token(u),user:pub(u)})}
  if(url==='/login'){
    const loginId=(d.phone||d.email||'').toLowerCase();
    let u=pg?(await q('SELECT * FROM users WHERE (phone=$1 OR lower(email)=$1) AND pass=$2',[loginId,hash(d.password||'')]))[0]
           :db.users.find(x=>(x.phone===loginId||(x.email||'').toLowerCase()===loginId)&&x.pass===hash(d.password||''));
    if(!u)return send(res,401,{error:'Wrong mobile or password'});
    return send(res,200,{token:token(u),user:pub(u)})}

  if(url==='/forgot'){
    const email=(d.email||'').toLowerCase();
    let u=pg?(await q('SELECT * FROM users WHERE lower(email)=$1',[email]))[0]:db.users.find(x=>(x.email||'').toLowerCase()===email);
    if(!u)return send(res,404,{error:'Email not registered'});
    const code=String(Math.floor(100000+Math.random()*900000)),exp=Date.now()+15*60000;
    if(pg)await q('UPDATE users SET reset_code=$1,reset_exp=$2 WHERE id=$3',[code,exp,u.id]);
    else{u.reset_code=code;u.reset_exp=exp;save()}
    let emailed=false;
    if(process.env.RESEND_API_KEY){
      try{const r=await fetch('https://api.resend.com/emails',{method:'POST',
        headers:{'Authorization':'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json'},
        body:JSON.stringify({from:process.env.MAIL_FROM||'Aspirants Connect <onboarding@resend.dev>',to:[email],
          subject:'Aspirants Connect password reset code',
          text:'Your password reset code is '+code+'. Valid for 15 minutes.'})});
        emailed=r.ok}catch(e){}
    }
    console.log('Reset code for',email,emailed?'emailed':'NOT emailed (no RESEND_API_KEY)');
    return send(res,200,{ok:true,emailed})}
  if(url==='/reset'){
    const email=(d.email||'').toLowerCase();
    let u=pg?(await q('SELECT * FROM users WHERE lower(email)=$1',[email]))[0]:db.users.find(x=>(x.email||'').toLowerCase()===email);
    if(!u||String(u.reset_code)!==String(d.code)||Number(u.reset_exp)<Date.now())
      return send(res,400,{error:'Wrong or expired code'});
    if(pg)await q('UPDATE users SET pass=$1,reset_code=NULL WHERE id=$2',[hash(d.password||''),u.id]);
    else{u.pass=hash(d.password||'');u.reset_code=null;save()}
    return send(res,200,{ok:true})}
  if(url==='/users'){
    let list=pg?await q('SELECT id,name,exam,plan FROM users ORDER BY at DESC LIMIT 50'):db.users.map(pub);
    return send(res,200,{users:list.filter(u=>String(u.id)!==String(me))})}
  if(url==='/friends/request'&&me){
    if(pg)await q("INSERT INTO friends VALUES($1,$2,'pending') ON CONFLICT DO NOTHING",[me,d.to]);
    else if(!db.friends.find(f=>f.a===me&&f.b===d.to)){db.friends.push({a:me,b:d.to,status:'pending'});save()}
    push(d.to,{type:'friend_request',from:me});return send(res,200,{ok:true})}
  if(url==='/friends/accept'&&me){
    if(pg){await q("UPDATE friends SET status='friends' WHERE a=$1 AND b=$2",[d.from,me]);
      await q("INSERT INTO friends VALUES($1,$2,'friends') ON CONFLICT(a,b) DO UPDATE SET status='friends'",[me,d.from])}
    else{db.friends.forEach(f=>{if(f.a===d.from&&f.b===me)f.status='friends'});
      if(!db.friends.find(f=>f.a===me&&f.b===d.from))db.friends.push({a:me,b:d.from,status:'friends'});save()}
    push(d.from,{type:'friend_accepted',from:me});return send(res,200,{ok:true})}
  if(url==='/friends'&&me){
    let fr,reqs;
    if(pg){fr=await q("SELECT u.id,u.name,u.exam FROM friends f JOIN users u ON u.id=f.b WHERE f.a=$1 AND f.status='friends'",[me]);
      reqs=await q("SELECT u.id,u.name,u.exam FROM friends f JOIN users u ON u.id=f.a WHERE f.b=$1 AND f.status='pending'",[me])}
    else{const byId=id=>pub(db.users.find(u=>u.id===id)||{});
      fr=db.friends.filter(f=>f.a===me&&f.status==='friends').map(f=>byId(f.b));
      reqs=db.friends.filter(f=>f.b===me&&f.status==='pending').map(f=>byId(f.a))}
    return send(res,200,{friends:fr,requests:reqs})}
  if(url==='/posts'&&req.method==='GET'){
    return send(res,200,{posts:pg?await q('SELECT * FROM posts ORDER BY at DESC LIMIT 50'):db.posts.slice(-50).reverse()})}
  if(url==='/posts'&&me){
    let u=pg?(await q('SELECT name FROM users WHERE id=$1',[me]))[0]:db.users.find(x=>x.id===me);
    const p={id:Date.now()+'',user_id:me,name:u?u.name:'Aspirant',text:d.text,likes:0,at:Date.now()};
    if(pg)await q('INSERT INTO posts VALUES($1,$2,$3,$4,$5,$6)',[p.id,p.user_id,p.name,p.text,0,p.at]);
    else{db.posts.push(p);save()}
    broadcast({type:'post',post:p});return send(res,200,{post:p})}
  if(url==='/stories'&&req.method==='GET'){
    return send(res,200,{stories:pg?await q('SELECT * FROM stories ORDER BY at DESC LIMIT 50'):db.stories.slice(-50).reverse()})}
  if(url==='/stories'&&me){
    const s={id:Date.now()+'',name:d.name,text:d.text,at:Date.now()};
    if(pg)await q('INSERT INTO stories VALUES($1,$2,$3,$4)',[s.id,s.name,s.text,s.at]);
    else{db.stories.push(s);save()}
    broadcast({type:'story',story:s});return send(res,200,{ok:true})}
  if(url==='/messages'&&me&&req.method==='GET'){
    const w=req.url.split('with=')[1];
    let list=pg?await q('SELECT * FROM messages WHERE (from_id=$1 AND to_id=$2) OR (from_id=$2 AND to_id=$1) ORDER BY at',[me,w])
      :db.messages.filter(m=>(m.from_id===me&&m.to_id===w)||(m.from_id===w&&m.to_id===me));
    return send(res,200,{messages:list})}
  if(url==='/messages'&&me){
    let fok=false;
    if(pg)fok=(await q("SELECT 1 FROM friends WHERE a=$1 AND b=$2 AND status='friends'",[me,d.to])).length>0;
    else fok=db.friends.some(f=>f.a===me&&f.b===d.to&&f.status==='friends');
    if(pg&&(await q('SELECT 1 FROM blocks WHERE (a=$1 AND b=$2) OR (a=$2 AND b=$1)',[me,d.to])).length)
      return send(res,403,{error:'Blocked'});
    if(!fok)return send(res,403,{error:'Friend accept pannina dhaan chat panna mudiyum'});
    const m={id:Date.now()+'',from_id:me,to_id:d.to,text:d.text,at:Date.now()};
    if(pg)await q('INSERT INTO messages VALUES($1,$2,$3,$4,$5)',[m.id,m.from_id,m.to_id,m.text,m.at]);
    else{db.messages.push(m);save()}
    push(d.to,{type:'message',message:m});return send(res,200,{message:m})}

  if(url==='/notifications'&&me){
    let list=pg?await q('SELECT * FROM notifications WHERE user_id=$1 ORDER BY at DESC LIMIT 30',[me]):[];
    return send(res,200,{notifications:list})}
  if(url==='/group'&&me&&req.method==='GET'){
    const exam=decodeURIComponent((req.url.split('exam=')[1]||''));
    let list=pg?await q('SELECT * FROM group_messages WHERE exam=$1 ORDER BY at DESC LIMIT 50',[exam]):[];
    return send(res,200,{messages:list.reverse()})}
  if(url==='/group'&&me){
    let u=pg?(await q('SELECT name,exam FROM users WHERE id=$1',[me]))[0]:db.users.find(x=>x.id===me);
    const m={id:Date.now()+'',exam:d.exam||u.exam,from_id:me,name:u?u.name:'Aspirant',text:d.text,at:Date.now()};
    if(pg)await q('INSERT INTO group_messages VALUES($1,$2,$3,$4,$5,$6)',[m.id,m.exam,m.from_id,m.name,m.text,m.at]);
    broadcast({type:'group_message',message:m});return send(res,200,{message:m})}
  if(url==='/call/signal'&&me){
    // only friends can call
    let ok=false;
    if(pg)ok=(await q("SELECT 1 FROM friends WHERE a=$1 AND b=$2 AND status='friends'",[me,d.to])).length>0;
    else ok=db.friends.some(f=>f.a===me&&f.b===d.to&&f.status==='friends');
    if(!ok)return send(res,403,{error:'Friend accept pannina dhaan call panna mudiyum'});
    push(d.to,{type:'call_signal',from:me,signal:d.signal,kind:d.kind});
    return send(res,200,{ok:true})}

  if(url==='/block'&&me){if(pg){await q('INSERT INTO blocks VALUES($1,$2) ON CONFLICT DO NOTHING',[me,d.to]);
    await q("DELETE FROM friends WHERE (a=$1 AND b=$2) OR (a=$2 AND b=$1)",[me,d.to])}
    return send(res,200,{ok:true})}
  if(url==='/report'&&me){if(pg)await q('INSERT INTO reports VALUES($1,$2,$3,$4,$5)',[Date.now()+'',me,d.about||'',d.reason||'',Date.now()]);
    return send(res,200,{ok:true})}
  if(url==='/messages/clear'&&me){if(pg)await q('DELETE FROM messages WHERE (from_id=$1 AND to_id=$2) OR (from_id=$2 AND to_id=$1)',[me,d.to]);
    return send(res,200,{ok:true})}

  if(url==='/profile/exam'&&me){if(pg)await q('UPDATE users SET exam=$1 WHERE id=$2',[d.exam,me]);
    return send(res,200,{ok:true,exam:d.exam})}
  if(url==='/friends/requests'&&me){let list=[];
    if(pg)list=await q("SELECT u.id,u.name,u.exam FROM friends f JOIN users u ON u.id=f.a WHERE f.b=$1 AND f.status='pending'",[me]);
    return send(res,200,{requests:list})}
  if(url==='/community'&&me&&req.method==='GET'){let list=pg?await q('SELECT * FROM communities ORDER BY at DESC LIMIT 50'):[];
    return send(res,200,{communities:list})}
  if(url==='/community'&&me){let u=pg?(await q('SELECT name FROM users WHERE id=$1',[me]))[0]:null;
    const c={id:Date.now()+'',name:d.name,owner:me,owner_name:u?u.name:'',at:Date.now()};
    if(pg)await q('INSERT INTO communities VALUES($1,$2,$3,$4,$5)',[c.id,c.name,c.owner,c.owner_name,c.at]);
    broadcast({type:'community',community:c});return send(res,200,{community:c})}

  if(url==='/premium/status'&&me){let list=pg?await q('SELECT exam,plan,until FROM exam_premium WHERE user_id=$1',[me]):[];
    return send(res,200,{premiums:list})}
  if(url==='/admin/data'){
    if((req.headers['x-admin-key']||'')!==(process.env.ADMIN_KEY||'aspirants-admin-2026'))return send(res,403,{error:'wrong key'});
    let users=[],posts=[],groups=[],counts={};
    if(pg){users=await q('SELECT id,name,phone,email,exam,plan,at FROM users ORDER BY at DESC LIMIT 100');
      posts=await q('SELECT * FROM posts ORDER BY at DESC LIMIT 50');
      groups=await q('SELECT * FROM group_messages ORDER BY at DESC LIMIT 50');
      counts={users:(await q('SELECT count(*) c FROM users'))[0].c,posts:(await q('SELECT count(*) c FROM posts'))[0].c,
        messages:(await q('SELECT count(*) c FROM messages'))[0].c,group:(await q('SELECT count(*) c FROM group_messages'))[0].c}}
    return send(res,200,{counts,users,posts,groups})}
  if(url==='/admin'){res.writeHead(200,{'Content-Type':'text/html'});
    return res.end(`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1">
<title>Aspirants Connect Admin</title>
<body style="font-family:sans-serif;background:#0b1026;color:#fff;padding:20px">
<h1>🎓 Aspirants Connect Admin Dashboard</h1>
<p>Admin key podunga:</p><input id=k type=password style="padding:12px;border-radius:10px;width:260px">
<button onclick=load() style="padding:12px 20px;border-radius:10px;background:#22c55e;color:#fff;border:0">Open Dashboard</button>
<div id=out style="margin-top:20px"></div>
<script>
function esc(s){return String(s||'').replace(/</g,'&lt;')}
function load(){fetch('/admin/data',{headers:{'x-admin-key':document.getElementById('k').value}})
.then(r=>r.json()).then(d=>{if(d.error){out.innerHTML='❌ Wrong key';return}
out.innerHTML='<h2>Users: '+d.counts.users+' | Posts: '+d.counts.posts+' | Chats: '+d.counts.messages+' | Group msgs: '+d.counts.group+'</h2>'
+'<h3>👥 Users</h3>'+d.users.map(u=>'<p>'+esc(u.name)+' — '+esc(u.exam)+' — '+esc(u.phone)+' — '+esc(u.email||'')+'</p>').join('')
+'<h3>📝 Posts</h3>'+d.posts.map(p=>'<p><b>'+esc(p.name)+':</b> '+esc(p.text)+'</p>').join('')
+'<h3>💬 Group Messages</h3>'+d.groups.map(g=>'<p>['+esc(g.exam)+'] <b>'+esc(g.name)+':</b> '+esc(g.text)+'</p>').join('')})}
</script></body>`)}
  send(res,404,{error:'not found'});
  }catch(e){send(res,500,{error:e.message})}
 });
});
try{
  const {WebSocketServer}=require('ws');
  const wss=new WebSocketServer({server});
  wss.on('connection',(ws,req)=>{
    try{const d=JSON.parse(Buffer.from((req.url.split('token=')[1]||''),'base64').toString());
      clients[d.id]=ws;ws._uid=d.id}catch(e){}
    ws.on('close',()=>{if(ws._uid)delete clients[ws._uid]});
  });
  console.log('WebSocket real-time ready');
}catch(e){console.log('ws missing')}
server.listen(PORT,()=>console.log('Aspirants Connect backend v2 on',PORT,pg?'PostgreSQL':'JSON'));
