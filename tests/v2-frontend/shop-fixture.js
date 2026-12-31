import {setupShop} from '../../apps/web/src/shop.js';
import {setupLanguage,setLanguage} from '../../apps/web/src/i18n.js';

// Keep the real API client and dialogs. Tests control response order, even
// when the transport would normally stop delivering an aborted response.
const requests=[];
window.fetch=(url,{method,body,signal})=>{
  const {promise,resolve}=Promise.withResolvers();
  requests.push({url,method,body,signal,resolve});
  return promise;
};
setupLanguage('en');
const equipped=[];
const shop=setupShop({onEquip:pack=>equipped.push(pack?.id??null),onAuth:()=>{}});
window.fixture={shop,setLanguage,equipped,requests};
