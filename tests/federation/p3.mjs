import {C,ok,until} from './lib.mjs'; import fs from 'fs';
const {v}=JSON.parse(fs.readFileSync('st.json')); const b=new C('bob'),c=new C('chloe'); await b.login('alice'); await c.login('chloe');
console.log('-- Alice coupée');
await c.put(v,{_id:'item:panne000001',type:'item',title:'Pendant la panne',ownerId:c.name,status:'available'}); ok(await until(async()=>(await b.doc(v,'item:panne000001')).title),'Bob et Chloé continuent sans Alice');
const inv=(await b.q('POST',`/api/circles/${v}/invites`,{})).code; const n=new C('bob'); await n.signup('nina',inv); ok(await n.login('nina')&&(await n.doc(v,'item:ancien0001')).title==='Perceuse neuve','nouveau membre chez Bob, il voit les objets d’Alice');
const me=await b.q('GET','/api/circles/'+v); ok(me.hosts.find(h=>h.name==='alice').error,'Alice signalée injoignable : '+me.hosts.find(h=>h.name==='alice').error);
const emma=me.members.find(m=>m.displayName==='Emma').name; await b.q('DELETE',`/api/circles/${v}/members/${emma}`); ok(b.s===200,'Bob retire Emma (inscrite chez Alice) pendant la panne');
