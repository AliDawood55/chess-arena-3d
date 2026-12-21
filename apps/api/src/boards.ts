// Server-owned cosmetic catalog. IDs and required levels are stable.
export const boardCatalog=[
 {id:'royal-ivory',level:1,name:'Royal Ivory',description:'The original ivory and charcoal marble arena.',light:'#F6E9CF',dark:'#6C5441',frame:'#B58B4F',finish:'marble',roughness:.34},
 {id:'sandstone',level:2,name:'Sandstone',description:'Warm limestone with a copper-toned border.',light:'#F8E4C8',dark:'#956041',frame:'#B48655',finish:'stone',roughness:.67},
 {id:'walnut-classic',level:3,name:'Walnut Classic',description:'Honey maple and deep walnut grain.',light:'#F0DBAD',dark:'#654630',frame:'#9E6D3D',finish:'wood',roughness:.47},
 {id:'jade-garden',level:4,name:'Jade Garden',description:'Cream stone and soft green jade.',light:'#F3F2DC',dark:'#477568',frame:'#A68C50',finish:'stone',roughness:.30},
 {id:'nordic',level:5,name:'Nordic Pearl',description:'Pearl ceramic and slate blue.',light:'#F2EEE3',dark:'#586B7D',frame:'#9BA8B4',finish:'stone',roughness:.43},
 {id:'rose-quartz',level:6,name:'Rose Quartz',description:'Blush marble and muted rose stone.',light:'#F9E3DC',dark:'#8C5960',frame:'#BD8B76',finish:'marble',roughness:.32},
 {id:'emerald-palace',level:7,name:'Emerald Palace',description:'Polished emerald marble with champagne-gold trim.',light:'#EDF3DD',dark:'#286454',frame:'#C3A254',finish:'marble',roughness:.27},
 {id:'sapphire',level:8,name:'Sapphire Court',description:'Porcelain and sapphire-blue stone.',light:'#EDF4FC',dark:'#3F6590',frame:'#AABDD4',finish:'stone',roughness:.28},
 {id:'imperial-onyx',level:9,name:'Imperial Onyx',description:'Ivory veined stone and refined charcoal violet.',light:'#F8E9D4',dark:'#4A4856',frame:'#C8AA73',finish:'marble',roughness:.24},
 {id:'golden-crown',level:10,name:'Golden Crown',description:'Champagne marble with an antique-gold frame.',light:'#FFF1D0',dark:'#91622B',frame:'#D8AD59',finish:'marble',roughness:.23}
] as const;
export const cosmeticXpPerMatch=20;
export const cosmeticDailyLimit=3;
export const cosmeticMinPlies=16;
export const xpPerLevel=100;
export const levelFromXp=(xp:number)=>1+Math.floor(xp/xpPerLevel);
export function boardCollection(xp:number,cosmeticXp:number,selectedLevel:number){
 const level=levelFromXp(xp);
 const selected=boardCatalog.find(b=>b.level===selectedLevel&&b.level<=level)||boardCatalog[0];
 const next=boardCatalog.find(b=>b.level>level)||null;
 return {level,xp,cosmeticXp,xpPerLevel,selectedId:selected.id,nextUnlock:next?{id:next.id,name:next.name,level:next.level,xpNeeded:(next.level-1)*xpPerLevel-xp}:null,
  boards:boardCatalog.map(b=>({...b,unlocked:b.level<=level})),
  earning:{xpPerMatch:cosmeticXpPerMatch,dailyLimit:cosmeticDailyLimit,minPlies:cosmeticMinPlies,perOpponentPerDay:1}};
}
