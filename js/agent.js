// Отдельный сеанс помощника только в памяти страницы. Не заменяем вход Левона.
import { SB_URL, SB_KEY } from "./db.js?v=41";
const $=s=>document.getElementById(s);
const id=new URL(location.href).searchParams.get("authorization_id");
let session,who;
const state=s=>{$("state").textContent=s};
const path="/auth/v1/oauth/authorizations/"+encodeURIComponent(id);
function destination(url) {
  const u=new URL(url);
  if(u.username||u.password||u.hash)throw Error();
  if(u.origin==="https://claude.ai"&&u.pathname==="/api/mcp/auth_callback")return "claude";
  if(u.origin==="https://chatgpt.com"&&/^\/(connector_platform_oauth_redirect|connector\/oauth\/[a-zA-Z0-9_-]+)$/.test(u.pathname))return "gpt";
  throw Error();
}
async function req(endpoint,body){
  const headers={apikey:SB_KEY,"Content-Type":"application/json"};
  if(session)headers.Authorization="Bearer "+session;
  const r=await fetch(SB_URL+endpoint,{method:body?"POST":"GET",headers,body:body?JSON.stringify(body):undefined,cache:"no-store",redirect:"error",signal:AbortSignal.timeout(18000)});
  if(!r.ok)throw Error();
  return r.json();
}
function finish(url){
  if(destination(url)!==who)throw Error();
  session=null;
  location.replace(url);
}
function fail(){
  session=null;
  $("decision").hidden=true;
  $("login").hidden=false;
  state("Вход не подтверждён. Проверьте выбор помощника и откройте новый запрос из его настроек.");
}
if(window.top!==window.self||!id||!/^[a-zA-Z0-9_-]{12,128}$/.test(id)){
  state("Начните подключение из настроек ChatGPT или Claude.");
}else{
  $("login").hidden=false;
  state("Проверим, кому будет открыт доступ. Ваш личный вход останется прежним.");
}
$("login").onsubmit=async e=>{
  e.preventDefault();
  if($("login").hidden)return;
  $("login").hidden=true;
  state("Проверяем вход и адрес приложения…");
  who=$("agent").value;
  const password=$("secret").value;
  $("secret").value="";
  try{
    const email="assistant-"+who+"@tropos.invalid";
    const auth=await req("/auth/v1/token?grant_type=password",{email,password});
    if(!auth.access_token||auth.user?.email!==email)throw Error();
    session=auth.access_token;
    const d=await req(path);
    if(d.redirect_url)return finish(d.redirect_url);
    if(d.authorization_id!==id||destination(d.redirect_uri)!==who||d.user?.id!==auth.user.id)throw Error();
    $("target").textContent=(who==="gpt"?"GPT · ChatGPT":"Claude")+" · "+new URL(d.redirect_uri).hostname;
    $("decision").hidden=false;
    state("Проверьте права перед подключением.");
  }catch{fail()}
};
async function decide(action){
  if(!session||$("decision").hidden)return;
  $("decision").hidden=true;
  state("Сохраняем решение…");
  try{finish((await req(path+"/consent",{action})).redirect_url)}catch{fail()}
}
$("yes").onclick=()=>decide("approve");
$("no").onclick=()=>decide("deny");
addEventListener("pagehide",()=>{session=null;$("secret").value="";$("decision").hidden=true});
