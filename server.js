// Aspirants Connect backend - ready to deploy when GitHub/hosting is given
const http=require('http'),fs=require('fs'),crypto=require('crypto');
const PORT=process.env.PORT||3000, ADMIN_KEY=process.env.ADMIN_KEY||'Aspirants@2026';
let db={users:[],stories:[],todos:{},stats:{installs:0,opens:0,signups:0}};
try{db=JSON.parse(fs.readFileSync('data.json'))}catch(e){}
const save=()=>fs.writeFileSync('data.json',JSON.stringify(db));
const hash=p=>crypto.scryptSync(p,'ac-salt',32).toString('hex');
const token=u=>Buffer.from(JSON.stringify({id:u.id,exp:Date.now()+30*864e5})).toString('base64');
function send(res,code,obj){res.writeHead(code,{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type,Authorization','Access-Control-Allow-Methods':'GET,POST,DELETE,OPTIONS'});res.end(JSON.stringify(obj))}
http.createServer((req,res)=>{
 if(req.method==='OPTIONS'){send(res,200,{});return}
 let body='';req.on('data',c=>body+=c);req.on('end',()=>{
  let d={};try{d=JSON.parse(body||'{}')}catch(e){}
  const url=req.url.split('?')[0];
  if(url==='/health')return send(res,200,{ok:true,app:'Aspirants Connect',users:db.users.length});
  if(url==='/track'){db.stats[d.type==='install'?'installs':'opens']++;save();return send(res,200,{ok:true})}
  if(url==='/register'){if(db.users.find(u=>u.phone===d.phone))return send(res,400,{error:'Already registered'});
   const u={id:Date.now()+'',name:d.name,phone:d.phone,pass:hash(d.password||''),exam:d.exam||'',plan:'free',at:Date.now()};
   db.users.push(u);db.stats.signups++;save();return send(res,200,{token:token(u),user:{name:u.name,exam:u.exam,plan:u.plan}})}
  if(url==='/login'){const u=db.users.find(x=>x.phone===d.phone&&x.pass===hash(d.password||''));
   if(!u)return send(res,401,{error:'Wrong mobile or password'});
   return send(res,200,{token:token(u),user:{name:u.name,exam:u.exam,plan:u.plan}})}
  if(url==='/stories'&&req.method==='GET')return send(res,200,{stories:db.stories.slice(-50)});
  if(url==='/stories'){db.stories.push({name:d.name,text:d.text,at:Date.now()});save();return send(res,200,{ok:true})}
  if(url==='/admin/stats'){if(req.headers['x-admin-key']!==ADMIN_KEY)return send(res,401,{error:'bad key'});
   return send(res,200,{users:db.users.length,premium:db.users.filter(u=>u.plan!=='free').length,stats:db.stats})}
  if(url==='/admin'){res.writeHead(200,{'Content-Type':'text/html'});
   return res.end('<h1>Aspirants Connect Admin</h1><p>Users: '+db.users.length+'</p><p>Premium: '+db.users.filter(u=>u.plan!=="free").length+'</p>')}
  send(res,404,{error:'not found'});
 });
}).listen(PORT,()=>console.log('Aspirants Connect backend on',PORT));
