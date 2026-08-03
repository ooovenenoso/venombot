export type EventKey='airdrop'|'cargo_ship'|'chinook'|'patrol_helicopter'|'halloween'|'christmas'|'easter'|'small_oil_rig'|'large_oil_rig'|'bradley_debris'|'helicopter_debris';
export type EventDefinition={key:EventKey;rceName:string;label:string;color:string;message:string;dedupeSeconds:number;detection:'direct'|'state'};
export const EVENT_CATALOG:readonly EventDefinition[]=[
 {key:'airdrop',rceName:'Airdrop',label:'AIRDROP',color:'#55CFFF',message:'A supply drop is inbound. Watch the skies.',dedupeSeconds:90,detection:'direct'},
 {key:'cargo_ship',rceName:'Cargo Ship',label:'CARGO SHIP',color:'#00D9FF',message:'The Cargo Ship has entered the map.',dedupeSeconds:300,detection:'direct'},
 {key:'chinook',rceName:'Chinook',label:'CHINOOK',color:'#FF9D00',message:'The Chinook helicopter is approaching.',dedupeSeconds:180,detection:'direct'},
 {key:'patrol_helicopter',rceName:'Patrol Helicopter',label:'PATROL HELICOPTER',color:'#FF3B30',message:'The Patrol Helicopter is active. Take cover.',dedupeSeconds:300,detection:'direct'},
 {key:'halloween',rceName:'Halloween',label:'HALLOWEEN',color:'#FF6600',message:'The Halloween event has started.',dedupeSeconds:1800,detection:'direct'},
 {key:'christmas',rceName:'Christmas',label:'CHRISTMAS',color:'#33CC66',message:'The Christmas event has started.',dedupeSeconds:1800,detection:'direct'},
 {key:'easter',rceName:'Easter',label:'EASTER',color:'#FF77CC',message:'The Easter event has started.',dedupeSeconds:1800,detection:'direct'},
 {key:'small_oil_rig',rceName:'Small Oil Rig',label:'SMALL OIL RIG',color:'#FFD700',message:'The locked crate event is active at Small Oil Rig.',dedupeSeconds:600,detection:'state'},
 {key:'large_oil_rig',rceName:'Oil Rig',label:'LARGE OIL RIG',color:'#FFB000',message:'The locked crate event is active at Large Oil Rig.',dedupeSeconds:600,detection:'state'},
 {key:'bradley_debris',rceName:'Bradley APC Debris',label:'BRADLEY APC',color:'#E65C00',message:'The Bradley APC debris field is now active.',dedupeSeconds:600,detection:'state'},
 {key:'helicopter_debris',rceName:'Patrol Helicopter Debris',label:'HELICOPTER DEBRIS',color:'#CC0033',message:'The Patrol Helicopter debris field is now active.',dedupeSeconds:600,detection:'state'},
] as const;
export const EVENT_COLOR_CHOICES={red:'#FF3B30',orange:'#FF9D00',yellow:'#FFD700',green:'#33CC66',sky_blue:'#55CFFF',blue:'#3377FF',purple:'#AA66FF',pink:'#FF77CC',white:'#FFFFFF'} as const;
export function eventByKey(key:string){return EVENT_CATALOG.find(e=>e.key===key)}
export function eventByRceName(name:string){return EVENT_CATALOG.find(e=>e.rceName.toLowerCase()===name.trim().toLowerCase())}
