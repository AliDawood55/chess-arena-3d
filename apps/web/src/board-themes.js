// The guest/default style is always available; all other equipped boards come
// from the authenticated, server-authorized collection endpoint.
export const DEFAULT_BOARD=Object.freeze({
 id:'royal-ivory',level:1,name:'Royal Ivory',description:'The original ivory and charcoal marble arena.',
 light:'#F6E9CF',dark:'#6C5441',frame:'#B58B4F',finish:'marble',roughness:.34,unlocked:true
});
const hex=/^#[0-9a-f]{6}$/i;
export function validBoard(b){
 return !!b&&typeof b.id==='string'&&/^[a-z0-9-]{1,40}$/.test(b.id)&&Number.isInteger(b.level)&&b.level>=1&&
   typeof b.name==='string'&&typeof b.description==='string'&&[b.light,b.dark,b.frame].every(c=>typeof c==='string'&&hex.test(c))&&
   ['marble','wood','stone'].includes(b.finish)&&Number.isFinite(b.roughness)&&b.roughness>=0&&b.roughness<=1&&typeof b.unlocked==='boolean';
}
export function boardStyle(element,board){
 const b=validBoard(board)?board:DEFAULT_BOARD;
 element.style.setProperty('--board-light',b.light);
 element.style.setProperty('--board-dark',b.dark);
 element.style.setProperty('--board-frame',b.frame);
 element.dataset.boardTheme=b.id;
 element.dataset.boardFinish=b.finish;
}
