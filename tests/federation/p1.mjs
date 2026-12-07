import {C,ok} from './lib.mjs'; import fs from 'fs';
const a=new C('alice');a.old=true; await a.signup('alice','abcd1234'); await a.login('alice');
const v=(await a.q('POST','/api/circles',{name:'Voisins'})).circle.db, f=(await a.q('POST','/api/circles',{name:'Famille'})).circle.db;
const inv=(await a.q('POST',`/api/circles/${v}/invites`,{})).code; const d=new C('alice');d.old=true; await d.signup('david',inv); await d.login('david');
const inv2=(await a.q('POST',`/api/circles/${v}/invites`,{})).code;
await a.put(v,{_id:'item:ancien0001',type:'item',title:'Perceuse',ownerId:'alice',ownerName:'Alice',status:'loaned',currentLoanId:'loan:x',_attachments:{photo:{content_type:'image/jpeg',data:Buffer.alloc(60000,7).toString('base64')}},hasPhoto:true});
await a.put(v,{_id:'loan:x',type:'loan',itemId:'item:ancien0001',lenderId:'alice',borrowerId:'david',status:'pending'});
await a.put(f,{_id:'item:secret0001',type:'item',title:'Secret de famille',ownerId:'alice'});
ok(a.s===201,'données anciennes créées chez Alice'); fs.writeFileSync('st.json',JSON.stringify({v,f,inv2}));
