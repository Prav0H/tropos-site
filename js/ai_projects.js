// Личные беседы открываются только у вошедшего в сервис пользователя.
// Ссылки для общего доступа и произвольные перенаправления не принимаем.
export const providers={
 gpt:{name:"ChatGPT",plugin:"Tropos Cloud",home:"https://chatgpt.com/",prefix:"https://chatgpt.com/c/"},
 claude:{name:"Claude",plugin:"Tropos claude",home:"https://claude.ai/new",prefix:"https://claude.ai/chat/"}
};
export function privateAddress(key,raw){
 const provider=Object.hasOwn(providers,key)&&providers[key];
 if(!provider||typeof raw!=="string")return "";
 const value=raw.trim().split(/[?#]/,1)[0].replace(/\/$/,"");
 if(!value.startsWith(provider.prefix))return "";
 const id=value.slice(provider.prefix.length);
 return /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)?provider.prefix+id.toLowerCase():"";
}
export function activeHelper(cfg,key){
 return !!cfg.enabled&&cfg[key+"_enabled"]!==false;
}
// Общая пауза сохраняет состав. Первый индивидуальный выбор запускает только его.
export function changeTeam(cfg,key){
 if(key==="enabled"){
  if(cfg.enabled)return {enabled:false};
  if(cfg.gpt_enabled===false&&cfg.claude_enabled===false)
   return {enabled:true,gpt_enabled:true,claude_enabled:true};
  return {enabled:true};
 }
 if(key!=="gpt_enabled"&&key!=="claude_enabled")return {[key]:!cfg[key]};
 const team={gpt_enabled:activeHelper(cfg,"gpt"),claude_enabled:activeHelper(cfg,"claude")};
 team[key]=!team[key];
 return {...team,enabled:team.gpt_enabled||team.claude_enabled,
  lead:team[cfg.lead+"_enabled"]?cfg.lead:team.gpt_enabled?"gpt":team.claude_enabled?"claude":cfg.lead};
}
export function instructions(project,key){
 return [
  "Это личный чат проекта «"+project.name+"» в Tropos (ID "+project.id+").",
  "Используй подключение "+providers[key].plugin+". По вопросам проекта сам проверяй его актуальные данные, задачи и общую память. Не проси повторять название.",
  "Когда я явно поручаю создать задачу, передать запрос команде, сохранить вектор или решение, внеси это в данный проект один раз и проверь результат.",
  "Личное обсуждение не публикуй. В чат проекта пиши по делу до 220 знаков. Без отдельного поручения не меняй деньги, права и не удаляй данные.",
  "По команде «Пауза Tropos» не обращайся к подключению в этом разговоре до «Продолжить Tropos». Если проект не совпал или нет доступа, остановись и сообщи об этом.",
  "Сейчас только прочитай этот проект и назови его, свой профиль и число открытых задач. Ничего не записывай."
 ].join(" ");
}
