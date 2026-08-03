/**
 * Rust Console Edition item spawn catalog.
 * Source: user-confirmed in-game Console spawn menu capture, 2026-07-14.
 * This intentionally replaces the previous PC-derived catalog.
 */
export type RustItem = { name: string; shortname: string; description: string };

export function searchRustItems(query: string, limit = 25): RustItem[] {
  const q = query.toLowerCase().trim();
  if (!q) return RUST_ITEMS.slice(0, limit);
  const exact: RustItem[] = [], starts: RustItem[] = [], contains: RustItem[] = [];
  for (const item of RUST_ITEMS) {
    const short = item.shortname.toLowerCase(), name = item.name.toLowerCase(), description = item.description.toLowerCase();
    if (short === q) exact.push(item);
    else if (short.startsWith(q)) starts.push(item);
    else if (short.includes(q) || name.includes(q) || description.includes(q)) contains.push(item);
  }
  return [...exact, ...starts, ...contains].slice(0, limit);
}

export function formatItemLabel(item: RustItem): string {
  return `${item.shortname} — ${item.name}`.slice(0, 100);
}

export const RUST_ITEMS: readonly RustItem[] = [
  {
    "name": "Abovegroundpool",
    "shortname": "abovegroundpool",
    "description": "Piscina elevada prefabricada. Decorativa, no funcional; coloca agua para que se vea como una piscina de verdad."
  },
  {
    "name": "Aiming Module MLRS",
    "shortname": "aiming.module.mlrs",
    "description": "Módulo de mira para el sistema MLRS (lanzacohetes múltiple). Necesario para apuntar el MLRS hacia coordenadas."
  },
  {
    "name": "Ammo Grenadelauncher Buckshot",
    "shortname": "ammo.grenadelauncher.buckshot",
    "description": "Munición de postas para el lanzagranadas. Dispersión alta en corto alcance."
  },
  {
    "name": "Ammo Grenadelauncher HE",
    "shortname": "ammo.grenadelauncher.he",
    "description": "Granada de alto explosivo para el lanzagranadas. Daño en área."
  },
  {
    "name": "Ammo Grenadelauncher Smoke",
    "shortname": "ammo.grenadelauncher.smoke",
    "description": "Granada de humo para el lanzagranadas. Crea cobertura visual."
  },
  {
    "name": "Ammo Handmade Shell",
    "shortname": "ammo.handmade.shell",
    "description": "Cartucho artesanal para escopeta. Daño bajo y poca precisión."
  },
  {
    "name": "Ammo Nailgun Nails",
    "shortname": "ammo.nailgun.nails",
    "description": "Clavos que se usan como munición para el Nailgun."
  },
  {
    "name": "Ammo Pistol",
    "shortname": "ammo.pistol",
    "description": "Munición estándar de pistola (9mm). Común."
  },
  {
    "name": "Ammo Pistol Fire",
    "shortname": "ammo.pistol.fire",
    "description": "Munición incendiaria de pistola."
  },
  {
    "name": "Ammo Pistol HV",
    "shortname": "ammo.pistol.hv",
    "description": "Munición HV (alta velocidad) de pistola. Mayor daño a larga distancia."
  },
  {
    "name": "Ammo Rifle",
    "shortname": "ammo.rifle",
    "description": "Munición estándar de rifle (5.56mm)."
  },
  {
    "name": "Ammo Rifle Explosive",
    "shortname": "ammo.rifle.explosive",
    "description": "Munición explosiva de rifle. Daño alto en impacto."
  },
  {
    "name": "Ammo Rifle HV",
    "shortname": "ammo.rifle.hv",
    "description": "Munición HV de rifle. Mayor daño balístico."
  },
  {
    "name": "Ammo Rifle Incendiary",
    "shortname": "ammo.rifle.incendiary",
    "description": "Munición incendiaria de rifle. Enciende fuego al impacto."
  },
  {
    "name": "Ammo Rocket Basic",
    "shortname": "ammo.rocket.basic",
    "description": "Cohete básico para el lanzacohetes."
  },
  {
    "name": "Ammo Rocket Fire",
    "shortname": "ammo.rocket.fire",
    "description": "Cohete incendiario."
  },
  {
    "name": "Ammo Rocket HV",
    "shortname": "ammo.rocket.hv",
    "description": "Cohete de alta velocidad."
  },
  {
    "name": "Ammo Rocket MLRS",
    "shortname": "ammo.rocket.mlrs",
    "description": "Cohete para el MLRS (lanzacohetes múltiple)."
  },
  {
    "name": "Ammo Rocket SAM",
    "shortname": "ammo.rocket.sam",
    "description": "Cohete SAM (misil tierra-aire) para derribar helicopteros."
  },
  {
    "name": "Ammo Rocket Seeker",
    "shortname": "ammo.rocket.seeker",
    "description": "Cohete teledirigido."
  },
  {
    "name": "Ammo Shotgun",
    "shortname": "ammo.shotgun",
    "description": "Cartucho estándar de escopeta (balas)."
  },
  {
    "name": "Ammo Shotgun Fire",
    "shortname": "ammo.shotgun.fire",
    "description": "Cartucho incendiario de escopeta."
  },
  {
    "name": "Ammo Shotgun Slug",
    "shortname": "ammo.shotgun.slug",
    "description": "Bala única (slug) de escopeta. Mayor alcance y precisión."
  },
  {
    "name": "Antiradpills",
    "shortname": "antiradpills",
    "description": "Pastillas anti-radiación. Eliminan el efecto de radiación acumulada."
  },
  {
    "name": "Apple",
    "shortname": "apple",
    "description": "Manzana. Comida cruda de bajo valor nutritivo."
  },
  {
    "name": "Arrow Bone",
    "shortname": "arrow.bone",
    "description": "Flecha de hueso para el arco/crossbow. Daño bajo."
  },
  {
    "name": "Arrow Fire",
    "shortname": "arrow.fire",
    "description": "Flecha incendiaria. Prende fuego al impacto."
  },
  {
    "name": "Arrow HV",
    "shortname": "arrow.hv",
    "description": "Flecha de alta velocidad (HV) para ballesta."
  },
  {
    "name": "Arrow Wooden",
    "shortname": "arrow.wooden",
    "description": "Flecha de madera estándar."
  },
  {
    "name": "Attire Banditguard",
    "shortname": "attire.banditguard",
    "description": "Atuendo de guardia bandido. Prenda cosmética NPC."
  },
  {
    "name": "Attire Hide Boots",
    "shortname": "attire.hide.boots",
    "description": "Botas de cuero crudo."
  },
  {
    "name": "Attire Hide Helterneck",
    "shortname": "attire.hide.helterneck",
    "description": "Top halter de cuero crudo."
  },
  {
    "name": "Attire Hide Pants",
    "shortname": "attire.hide.pants",
    "description": "Pantalones de cuero crudo."
  },
  {
    "name": "Attire Hide Poncho",
    "shortname": "attire.hide.poncho",
    "description": "Poncho de cuero crudo."
  },
  {
    "name": "Attire Hide Skirt",
    "shortname": "attire.hide.skirt",
    "description": "Falda de cuero crudo."
  },
  {
    "name": "Attire Hide Vest",
    "shortname": "attire.hide.vest",
    "description": "Chaleco de cuero crudo."
  },
  {
    "name": "Autoturret",
    "shortname": "autoturret",
    "description": "Torreta automática. Dispara a cualquier jugador o NPC hostil detectado. Requiere electricidad y autorización."
  },
  {
    "name": "Axe Salvaged",
    "shortname": "axe.salvaged",
    "description": "Hacha de salvage. Arma cuerpo a cuerpo y herramienta para talar/cosechar."
  },
  {
    "name": "Bandage",
    "shortname": "bandage",
    "description": "Vendas. Curación lenta de salud."
  },
  {
    "name": "Barricade Concrete",
    "shortname": "barricade.concrete",
    "description": "Barrera de concreto. Bloque defensivo de alto HP."
  },
  {
    "name": "Barricade Metal",
    "shortname": "barricade.metal",
    "description": "Barrera de metal."
  },
  {
    "name": "Barricade Sandbags",
    "shortname": "barricade.sandbags",
    "description": "Barrera de sacos de arena. Defensa básica."
  },
  {
    "name": "Barricade Stone",
    "shortname": "barricade.stone",
    "description": "Barrera de piedra."
  },
  {
    "name": "Barricade Wood",
    "shortname": "barricade.wood",
    "description": "Barrera de madera."
  },
  {
    "name": "Barricade Wood Cover",
    "shortname": "barricade.wood.cover",
    "description": "Barrera de madera con cubierta protectora."
  },
  {
    "name": "Barricade Woodwire",
    "shortname": "barricade.woodwire",
    "description": "Barrera de madera con alambre."
  },
  {
    "name": "Bathtub Planter",
    "shortname": "bathtub.planter",
    "description": "Bañera usada como maceta/jardinera."
  },
  {
    "name": "BBQ",
    "shortname": "bbq",
    "description": "Parrilla BBQ. Permite cocinar carne (comida con bonus)."
  },
  {
    "name": "Beachchair",
    "shortname": "beachchair",
    "description": "Silla de playa. Decorativa."
  },
  {
    "name": "Beachparasol",
    "shortname": "beachparasol",
    "description": "Sombrilla de playa. Decorativa."
  },
  {
    "name": "Beachtable",
    "shortname": "beachtable",
    "description": "Mesa de playa. Decorativa."
  },
  {
    "name": "Beachtowel",
    "shortname": "beachtowel",
    "description": "Toalla de playa. Decorativa."
  },
  {
    "name": "Beanbagseatfabric",
    "shortname": "beanbagseatfabric",
    "description": "Puff de tela (asiento)."
  },
  {
    "name": "Beanbagseatheather",
    "shortname": "beanbagseatheather",
    "description": "Puff de cuero (asiento)."
  },
  {
    "name": "Bearmeat",
    "shortname": "bearmeat",
    "description": "Carne cruda de oso. Comida con riesgo de intoxicación si se come cruda."
  },
  {
    "name": "Bearmeat Cooked",
    "shortname": "bearmeat.cooked",
    "description": "Carne cocida de oso. Buena nutrición y agua."
  },
  {
    "name": "Bed",
    "shortname": "bed",
    "description": "Cama. Punto de reaparición del jugador. Hay que reclamarla con el botón de uso."
  },
  {
    "name": "Black Raspberries",
    "shortname": "black.raspberries",
    "description": "Frambuesas negras. Comida cruda y semilla para plantar."
  },
  {
    "name": "Blue Berry",
    "shortname": "blue.berry",
    "description": "Arándano. Comida cruda y semilla para plantar."
  },
  {
    "name": "Blueberries",
    "shortname": "blueberries",
    "description": "Arándanos. Igual que `blue.berry` (alias/legacy)."
  },
  {
    "name": "Blunderbuss",
    "shortname": "blunderbuss",
    "description": "Trabuco. Arma de fuego cuerpo a cuerpo (cañón corto)."
  },
  {
    "name": "Bone Armor Suit",
    "shortname": "bone.armor.suit",
    "description": "Armadura de huesos. Traje de hueso de bajo costo."
  },
  {
    "name": "Bone Club",
    "shortname": "bone.club",
    "description": "Garrote de hueso. Arma cuerpo a cuerpo."
  },
  {
    "name": "Bone Fragments",
    "shortname": "bone.fragments",
    "description": "Fragmentos de hueso. Material de crafteo."
  },
  {
    "name": "Boogieboard",
    "shortname": "boogieboard",
    "description": "Tabla de bodyboard. Decorativa, se puede equipar en la espalda."
  },
  {
    "name": "Boots Frog",
    "shortname": "boots.frog",
    "description": "Botas de rana (cosméticas, dye verde)."
  },
  {
    "name": "Botabag",
    "shortname": "botabag",
    "description": "Bolsa de botánica. Decorativa."
  },
  {
    "name": "Bow Compound",
    "shortname": "bow.compound",
    "description": "Arco compuesto. Arma a distancia silenciosa."
  },
  {
    "name": "Bow Hunting",
    "shortname": "bow.hunting",
    "description": "Arco de caza. Arma cuerpo a distancia silenciosa."
  },
  {
    "name": "Box Repair Bench",
    "shortname": "box.repair.bench",
    "description": "Banco de reparación. Repara items dañados con materiales."
  },
  {
    "name": "Box Wooden",
    "shortname": "box.wooden",
    "description": "Caja de madera. Almacenamiento pequeño."
  },
  {
    "name": "Box Wooden Large",
    "shortname": "box.wooden.large",
    "description": "Caja de madera grande. Almacenamiento mediano."
  },
  {
    "name": "Bucket Helmet",
    "shortname": "bucket.helmet",
    "description": "Casco de balde. Armadura de cabeza improvisada."
  },
  {
    "name": "Bucket Water",
    "shortname": "bucket.water",
    "description": "Balde con agua. Recurso líquido."
  },
  {
    "name": "Building Planner",
    "shortname": "building.planner",
    "description": "Planificador de construcción. Herramienta para colocar y rotar estructuras."
  },
  {
    "name": "Burlap Gloves",
    "shortname": "burlap.gloves",
    "description": "Guantes de arpillera. Protección mínima para manos."
  },
  {
    "name": "Burlap Gloves New",
    "shortname": "burlap.gloves.new",
    "description": "Guantes de arpillera (variante visual nueva)."
  },
  {
    "name": "Burlap Headwrap",
    "shortname": "burlap.headwrap",
    "description": "Turbante de arpillera. Cabeza."
  },
  {
    "name": "Burlap Shirt",
    "shortname": "burlap.shirt",
    "description": "Camisa de arpillera. Torso."
  },
  {
    "name": "Burlap Shoes",
    "shortname": "burlap.shoes",
    "description": "Zapatos de arpillera. Pies."
  },
  {
    "name": "Burlap Trousers",
    "shortname": "burlap.trousers",
    "description": "Pantalones de arpillera. Piernas."
  },
  {
    "name": "Cactusflesh",
    "shortname": "cactusflesh",
    "description": "Pulpa de cactus. Comida y agua; córtalo con un machete."
  },
  {
    "name": "Cakefiveyear",
    "shortname": "cakefiveyear",
    "description": "Torta de 5º aniversario. Item cosmético/comestible de evento."
  },
  {
    "name": "Campfire",
    "shortname": "campfire",
    "description": "Fogata. Cocina comida y provee luz/calor. Requiere madera para combustible."
  },
  {
    "name": "Can Beans",
    "shortname": "can.beans",
    "description": "Lata de frijoles. Comida enlatada de buena nutrición."
  },
  {
    "name": "Can Beans Empty",
    "shortname": "can.beans.empty",
    "description": "Lata de frijoles vacía. Material de crafteo."
  },
  {
    "name": "Can Tuna",
    "shortname": "can.tuna",
    "description": "Lata de atún. Comida enlatada de excelente nutrición."
  },
  {
    "name": "Can Tuna Empty",
    "shortname": "can.tuna.empty",
    "description": "Lata de atún vacía. Material de crafteo."
  },
  {
    "name": "Carburetor1",
    "shortname": "carburetor1",
    "description": "Carburador de nivel 1. Componente para vehículos."
  },
  {
    "name": "Carburetor2",
    "shortname": "carburetor2",
    "description": "Carburador de nivel 2. Mejora de rendimiento vehicular."
  },
  {
    "name": "Carburetor3",
    "shortname": "carburetor3",
    "description": "Carburador de nivel 3. Componente top-tier para vehículos."
  },
  {
    "name": "CCTV Camera",
    "shortname": "cctv.camera",
    "description": "Cámara CCTV. Se conecta al sistema eléctrico para vigilancia remota vía monitor."
  },
  {
    "name": "Ceilinglight",
    "shortname": "ceilinglight",
    "description": "Lámpara de techo. Luz alimentada por electricidad."
  },
  {
    "name": "Chainsaw",
    "shortname": "chainsaw",
    "description": "Motosierra. Herramienta de tala rápida y arma cuerpo a cuerpo."
  },
  {
    "name": "Chair",
    "shortname": "chair",
    "description": "Silla. Mobiliario."
  },
  {
    "name": "Chair Ejector Seat",
    "shortname": "chair.ejector.seat",
    "description": "Asiento eyector. Silla con eyección (cosmética/divertida)."
  },
  {
    "name": "Chair Icethrone",
    "shortname": "chair.icethrone",
    "description": "Trono de hielo. Mobiliario cosmético."
  },
  {
    "name": "Charcoal",
    "shortname": "charcoal",
    "description": "Carbón vegetal. Combustible eficiente para horno/fogata."
  },
  {
    "name": "Chicken Cooked",
    "shortname": "chicken.cooked",
    "description": "Pollo cocido. Comida de buena nutrición."
  },
  {
    "name": "Chicken Costume",
    "shortname": "chicken.costume",
    "description": "Disfraz de pollo. Cosmético, se coloca en la espalda."
  },
  {
    "name": "Chicken Raw",
    "shortname": "chicken.raw",
    "description": "Pollo crudo. Comida con riesgo de intoxicación."
  },
  {
    "name": "Chocholate",
    "shortname": "chocholate",
    "description": "Chocolate. Comida chatarra de baja nutrición."
  },
  {
    "name": "Clone Blue Berry",
    "shortname": "clone.blue.berry",
    "description": "Clon de arándano. Genética para hidroponía."
  },
  {
    "name": "Clone Corn",
    "shortname": "clone.corn",
    "description": "Clon de maíz. Genética para hidroponía."
  },
  {
    "name": "Clone Green Berry",
    "shortname": "clone.green.berry",
    "description": "Clon de baya verde. Genética para hidroponía."
  },
  {
    "name": "Clone Hemp",
    "shortname": "clone.hemp",
    "description": "Clon de cáñamo. Genética para hidroponía."
  },
  {
    "name": "Clone Potato",
    "shortname": "clone.potato",
    "description": "Clon de papa. Genética para hidroponía."
  },
  {
    "name": "Clone Pumpkin",
    "shortname": "clone.pumpkin",
    "description": "Clon de calabaza. Genética para hidroponía."
  },
  {
    "name": "Clone Red Berry",
    "shortname": "clone.red.berry",
    "description": "Clon de baya roja. Genética para hidroponía."
  },
  {
    "name": "Clone White Berry",
    "shortname": "clone.white.berry",
    "description": "Clon de baya blanca. Genética para hidroponía."
  },
  {
    "name": "Clone Yellow Berry",
    "shortname": "clone.yellow.berry",
    "description": "Clon de baya amarilla. Genética para hidroponía."
  },
  {
    "name": "Cloth",
    "shortname": "cloth",
    "description": "Tela. Material de crafteo para ropa y vendas."
  },
  {
    "name": "Coffeecan Helmet",
    "shortname": "coffeecan.helmet",
    "description": "Casco de lata de café. Armadura improvisada de cabeza."
  },
  {
    "name": "Composter",
    "shortname": "composter",
    "description": "Compostera. Convierte alimentos en fertilizante y composta."
  },
  {
    "name": "Computerstation",
    "shortname": "computerstation",
    "description": "Estación de computadora. Craftea comandos de programación."
  },
  {
    "name": "Concretehatchet",
    "shortname": "concretehatchet",
    "description": "Hacha de concreto. Herramienta muy eficiente."
  },
  {
    "name": "Concretepickaxe",
    "shortname": "concretepickaxe",
    "description": "Pico de concreto. Herramienta de minería top-tier."
  },
  {
    "name": "Corn",
    "shortname": "corn",
    "description": "Maíz. Comida cruda y semilla."
  },
  {
    "name": "Crankshaft1",
    "shortname": "crankshaft1",
    "description": "Cigüeñal nivel 1. Componente vehicular."
  },
  {
    "name": "Crankshaft2",
    "shortname": "crankshaft2",
    "description": "Cigüeñal nivel 2. Componente vehicular."
  },
  {
    "name": "Crankshaft3",
    "shortname": "crankshaft3",
    "description": "Cigüeñal nivel 3. Componente vehicular."
  },
  {
    "name": "Crossbow",
    "shortname": "crossbow",
    "description": "Ballesta. Arma silenciosa de alto daño por tiro."
  },
  {
    "name": "Crude Oil",
    "shortname": "crude.oil",
    "description": "Petróleo crudo. Recurso extraído con bomba de petróleo."
  },
  {
    "name": "Cupboard Tool",
    "shortname": "cupboard.tool",
    "description": "Gabinete de herramientas. Caja de almacenamiento de herramientas."
  },
  {
    "name": "Deer Skull Mask",
    "shortname": "deer.skull.mask",
    "description": "Máscara de cráneo de ciervo. Cosmética."
  },
  {
    "name": "Deermeat Cooked",
    "shortname": "deermeat.cooked",
    "description": "Carne de ciervo cocida. Excelente nutrición."
  },
  {
    "name": "Deermeat Raw",
    "shortname": "deermeat.raw",
    "description": "Carne de ciervo cruda. Riesgo de intoxicación."
  },
  {
    "name": "Diesel Barrel",
    "shortname": "diesel_barrel",
    "description": "Barril de diésel. Combustible refinado."
  },
  {
    "name": "Diving Fins",
    "shortname": "diving.fins",
    "description": "Aletas de buceo. Incrementan velocidad de nado."
  },
  {
    "name": "Diving Mask",
    "shortname": "diving.mask",
    "description": "Máscara de buceo. Visión subacuática."
  },
  {
    "name": "Diving Tank",
    "shortname": "diving.tank",
    "description": "Tanque de buceo. Suministra oxígeno bajo el agua."
  },
  {
    "name": "Diving Wetsuit",
    "shortname": "diving.wetsuit",
    "description": "Traje de buceo. Protección y flotabilidad."
  },
  {
    "name": "Door Double Hinged Bardoors",
    "shortname": "door.double.hinged.bardoors",
    "description": "Puerta doble con bisagras, tipo bar."
  },
  {
    "name": "Door Double Hinged Metal",
    "shortname": "door.double.hinged.metal",
    "description": "Puerta doble de metal."
  },
  {
    "name": "Door Double Hinged Toptier",
    "shortname": "door.double.hinged.toptier",
    "description": "Puerta doble top-tier (alto HP)."
  },
  {
    "name": "Door Double Hinged Wood",
    "shortname": "door.double.hinged.wood",
    "description": "Puerta doble de madera."
  },
  {
    "name": "Door Hinged Metal",
    "shortname": "door.hinged.metal",
    "description": "Puerta de metal con bisagras."
  },
  {
    "name": "Door Hinged Toptier",
    "shortname": "door.hinged.toptier",
    "description": "Puerta top-tier con bisagras."
  },
  {
    "name": "Door Hinged Wood",
    "shortname": "door.hinged.wood",
    "description": "Puerta de madera con bisagras."
  },
  {
    "name": "Door Key",
    "shortname": "door.key",
    "description": "Llave de puerta. Abre puertas con cerradura."
  },
  {
    "name": "Drone",
    "shortname": "drone",
    "description": "Drone de vigilancia. Vuela y transmite video a un monitor."
  },
  {
    "name": "Dropbox",
    "shortname": "dropbox",
    "description": "Caja de entrega. Almacenamiento simple."
  },
  {
    "name": "Electric Andswitch",
    "shortname": "electric.andswitch",
    "description": "Interruptor AND eléctrico. Activa salida solo si ambas entradas están energizadas."
  },
  {
    "name": "Electric Audioalarm",
    "shortname": "electric.audioalarm",
    "description": "Alarma de audio eléctrica. Emite sonido al activarse."
  },
  {
    "name": "Electric Battery Rechargable Large",
    "shortname": "electric.battery.rechargable.large",
    "description": "Batería recargable grande. Almacena energía."
  },
  {
    "name": "Electric Battery Rechargable Medium",
    "shortname": "electric.battery.rechargable.medium",
    "description": "Batería recargable mediana."
  },
  {
    "name": "Electric Battery Rechargable Small",
    "shortname": "electric.battery.rechargable.small",
    "description": "Batería recargable pequeña."
  },
  {
    "name": "Electric Blocker",
    "shortname": "electric.blocker",
    "description": "Bloqueador eléctrico. Filtra fuentes activas por Branch/Memory Cell."
  },
  {
    "name": "Electric Bulbstringlights",
    "shortname": "electric.bulbstringlights",
    "description": "Cadena de bombillas decorativa."
  },
  {
    "name": "Electric Button",
    "shortname": "electric.button",
    "description": "Botón eléctrico. Interruptor manual."
  },
  {
    "name": "Electric Chandelier",
    "shortname": "electric.chandelier",
    "description": "Candelabro eléctrico."
  },
  {
    "name": "Electric Counter",
    "shortname": "electric.counter",
    "description": "Contador eléctrico. Cuenta activaciones."
  },
  {
    "name": "Electric Doorcontroller",
    "shortname": "electric.doorcontroller",
    "description": "Controlador de puerta eléctrico. Para puertas automáticas."
  },
  {
    "name": "Electric Fairylights",
    "shortname": "electric.fairylights",
    "description": "Luces de hada (fairy lights). Cadena decorativa."
  },
  {
    "name": "Electric Flasherlight",
    "shortname": "electric.flasherlight",
    "description": "Luz parpadeante. Luz intermitente alimentada por electricidad."
  },
  {
    "name": "Electric Fluorescentlight",
    "shortname": "electric.fluorescentlight",
    "description": "Luz fluorescente."
  },
  {
    "name": "Electric Fluorescentlight Ceiling",
    "shortname": "electric.fluorescentlight.ceiling",
    "description": "Luz fluorescente de techo."
  },
  {
    "name": "Electric Fuelgenerator Small",
    "shortname": "electric.fuelgenerator.small",
    "description": "Generador pequeño a combustible (diésel/lowgrade)."
  },
  {
    "name": "Electric Furnace",
    "shortname": "electric.furnace",
    "description": "Horno eléctrico. Funde minerales, sin necesidad de carbón."
  },
  {
    "name": "Electric Generator Small",
    "shortname": "electric.generator.small",
    "description": "Generador eléctrico pequeño (a viento u otro)."
  },
  {
    "name": "Electric Hbhfsensor",
    "shortname": "electric.hbhfsensor",
    "description": "Sensor HBHF (counter de jugadores cercanos). Detecta humanos."
  },
  {
    "name": "Electric Heater",
    "shortname": "electric.heater",
    "description": "Calentador eléctrico. Provee calor en zonas frías."
  },
  {
    "name": "Electric Igniter",
    "shortname": "electric.igniter",
    "description": "Encendedor eléctrico. Enciende fogatas/hornos automáticamente."
  },
  {
    "name": "Electric Laserdetector",
    "shortname": "electric.laserdetector",
    "description": "Detector láser. Sensor tipo haz invisible."
  },
  {
    "name": "Electric Orswitch",
    "shortname": "electric.orswitch",
    "description": "Interruptor OR. Salida activa si alguna entrada está energizada."
  },
  {
    "name": "Electric Pressurepad",
    "shortname": "electric.pressurepad",
    "description": "Placa de presión eléctrica. Activa al pisarla."
  },
  {
    "name": "Electric Random Switch",
    "shortname": "electric.random.switch",
    "description": "Interruptor aleatorio. Salida probabilística."
  },
  {
    "name": "Electric RF Broadcaster",
    "shortname": "electric.rf.broadcaster",
    "description": "Emisor RF. Envía señal de radio frecuencia (paired con receiver)."
  },
  {
    "name": "Electric RF Receiver",
    "shortname": "electric.rf.receiver",
    "description": "Receptor RF. Recibe señal de un RF broadcaster."
  },
  {
    "name": "Electric Seismicsensor",
    "shortname": "electric.seismicsensor",
    "description": "Sensor sísmico. Detecta movimiento en el suelo."
  },
  {
    "name": "Electric Sirenlight",
    "shortname": "electric.sirenlight",
    "description": "Sirena con luz. Alarma audiovisual."
  },
  {
    "name": "Electric Solarpanel Large",
    "shortname": "electric.solarpanel.large",
    "description": "Panel solar grande. Genera electricidad del sol."
  },
  {
    "name": "Electric Splitter",
    "shortname": "electric.splitter",
    "description": "Divisor eléctrico. Divide energía entre múltiples ramas."
  },
  {
    "name": "Electric Spotlight",
    "shortname": "electric.spotlight",
    "description": "Reflector/foco eléctrico."
  },
  {
    "name": "Electric Spotlight Tripod",
    "shortname": "electric.spotlight.tripod",
    "description": "Reflector sobre trípode."
  },
  {
    "name": "Electric Sprinkler",
    "shortname": "electric.sprinkler",
    "description": "Rociador. Apaga fuego en su radio de acción."
  },
  {
    "name": "Electric Switch",
    "shortname": "electric.switch",
    "description": "Interruptor eléctrico básico."
  },
  {
    "name": "Electric Tablelight",
    "shortname": "electric.tablelight",
    "description": "Lámpara de mesa eléctrica."
  },
  {
    "name": "Electric Teslacoil",
    "shortname": "electric.teslacoil",
    "description": "Bobina de Tesla. Genera chispas/daño."
  },
  {
    "name": "Electric Timer",
    "shortname": "electric.timer",
    "description": "Timer eléctrico. Activa salida después de N segundos."
  },
  {
    "name": "Electric Wallcabinet",
    "shortname": "electric.wallcabinet",
    "description": "Gabinete de pared eléctrico. Distribuye y protege cableado."
  },
  {
    "name": "Electric Xorswitch",
    "shortname": "electric.xorswitch",
    "description": "Interruptor XOR. Salida activa solo si entradas difieren."
  },
  {
    "name": "Electrical Branch",
    "shortname": "electrical.branch",
    "description": "Rama eléctrica. Distribuye electricidad a múltiples dispositivos."
  },
  {
    "name": "Electrical Combiner",
    "shortname": "electrical.combiner",
    "description": "Combinador eléctrico. Combina entradas en una salida (AND lógico)."
  },
  {
    "name": "Electrical Memorycell",
    "shortname": "electrical.memorycell",
    "description": "Celda de memoria eléctrica. Guarda estado on/off y combina con corriente."
  },
  {
    "name": "Elevator",
    "shortname": "elevator",
    "description": "Elevador. Mueve jugadores verticalmente entre pisos."
  },
  {
    "name": "Explosive Satchel",
    "shortname": "explosive.satchel",
    "description": "Bolsa explosiva (satchel charge). C4 colocable y detonado remotamente."
  },
  {
    "name": "Explosive Timed",
    "shortname": "explosive.timed",
    "description": "Explosivo temporizado. Detona después de un tiempo."
  },
  {
    "name": "Explosives",
    "shortname": "explosives",
    "description": "Explosivos genéricos (recursos)."
  },
  {
    "name": "Fat Animal",
    "shortname": "fat.animal",
    "description": "Grasa animal. Recurso de crafteo (vela, lubricante, etc.)."
  },
  {
    "name": "Fertilizer",
    "shortname": "fertilizer",
    "description": "Fertilizante. Aumenta velocidad de crecimiento en plantaciones."
  },
  {
    "name": "Fireplace Stone",
    "shortname": "fireplace.stone",
    "description": "Chimenea de piedra. Crea fuego decorativo."
  },
  {
    "name": "Fish Anchovy",
    "shortname": "fish.anchovy",
    "description": "Anchoa. Pez crudo pequeño."
  },
  {
    "name": "Fish Catfish",
    "shortname": "fish.catfish",
    "description": "Bagre. Pez crudo."
  },
  {
    "name": "Fish Cooked",
    "shortname": "fish.cooked",
    "description": "Pescado cocinado (genérico)."
  },
  {
    "name": "Fish Herring",
    "shortname": "fish.herring",
    "description": "Arenque. Pez crudo común."
  },
  {
    "name": "Fish Minnows",
    "shortname": "fish.minnows",
    "description": "Peces pequeños (pececillos)."
  },
  {
    "name": "Fish Orangeroughy",
    "shortname": "fish.orangeroughy",
    "description": "Pez reloj anaranjado."
  },
  {
    "name": "Fish Raw",
    "shortname": "fish.raw",
    "description": "Pescado crudo genérico."
  },
  {
    "name": "Fish Salmon",
    "shortname": "fish.salmon",
    "description": "Salmón. Pez crudo de buena nutrición."
  },
  {
    "name": "Fish Sardine",
    "shortname": "fish.sardine",
    "description": "Sardina. Pez crudo pequeño."
  },
  {
    "name": "Fish Smallshark",
    "shortname": "fish.smallshark",
    "description": "Tiburón pequeño. Pez crudo raro de excelente comida."
  },
  {
    "name": "Fish Troutsmall",
    "shortname": "fish.troutsmall",
    "description": "Trucha pequeña."
  },
  {
    "name": "Fish Yellowperch",
    "shortname": "fish.yellowperch",
    "description": "Perca amarilla. Pez crudo."
  },
  {
    "name": "Fishingrod Handmade",
    "shortname": "fishingrod.handmade",
    "description": "Caña de pescar artesanal. Permite pescar."
  },
  {
    "name": "Fishtrap Small",
    "shortname": "fishtrap.small",
    "description": "Trampa para peces pequeña. Captura peces al colocarla en agua."
  },
  {
    "name": "Fishtrophy",
    "shortname": "fishtrophy",
    "description": "Trofeo de pesca. Decoración."
  },
  {
    "name": "Flamethrower",
    "shortname": "flamethrower",
    "description": "Lanzallamas. Arma de área, incendia."
  },
  {
    "name": "Flameturret",
    "shortname": "flameturret",
    "description": "Torreta lanzallamas. Versión automática para defensa."
  },
  {
    "name": "Flare",
    "shortname": "flare",
    "description": "Bengala. Señal visual de socorro o marcadora."
  },
  {
    "name": "Flashlight Held",
    "shortname": "flashlight.held",
    "description": "Linterna de mano. Iluminación personal."
  },
  {
    "name": "Floor Grill",
    "shortname": "floor.grill",
    "description": "Rejilla de piso. Piso con cuadrícula."
  },
  {
    "name": "Floor Ladder Hatch",
    "shortname": "floor.ladder.hatch",
    "description": "Trampilla de piso con escalera. Acceso entre pisos."
  },
  {
    "name": "Floor Triangle Grill",
    "shortname": "floor.triangle.grill",
    "description": "Rejilla triangular de piso."
  },
  {
    "name": "Floor Triangle Ladder Hatch",
    "shortname": "floor.triangle.ladder.hatch",
    "description": "Trampilla triangular con escalera."
  },
  {
    "name": "Fluid Combiner",
    "shortname": "fluid.combiner",
    "description": "Combinador de fluidos. Mezcla líquidos en sistema de cañerías."
  },
  {
    "name": "Fluid Splitter",
    "shortname": "fluid.splitter",
    "description": "Divisor de fluidos. Distribuye líquido entre múltiples salidas."
  },
  {
    "name": "Fluid Switch",
    "shortname": "fluid.switch",
    "description": "Switch de fluidos. Abre/cierra flujo."
  },
  {
    "name": "Fridge",
    "shortname": "fridge",
    "description": "Refrigerador. Conserva comida por más tiempo; requiere electricidad."
  },
  {
    "name": "Frontier Hatchet",
    "shortname": "frontier_hatchet",
    "description": "Hacha de frontera. Herramienta de leñador de DLC frontier."
  },
  {
    "name": "Fun Guitar",
    "shortname": "fun.guitar",
    "description": "Guitarra. Instrumento decorativo."
  },
  {
    "name": "Furnace",
    "shortname": "furnace",
    "description": "Horno grande. Funde minerales, cocina; necesita carbón o leña."
  },
  {
    "name": "Furnace Large",
    "shortname": "furnace.large",
    "description": "Horno extra grande. Mayor capacidad de fundición."
  },
  {
    "name": "Fuse",
    "shortname": "fuse",
    "description": "Mecha/fusible. Componente de explosivos."
  },
  {
    "name": "Gates External High Adobe",
    "shortname": "gates.external.high.adobe",
    "description": "Puerta externa alta de adobe."
  },
  {
    "name": "Gates External High Legacy",
    "shortname": "gates.external.high.legacy",
    "description": "Puerta externa alta legacy (viejo modelo)."
  },
  {
    "name": "Gates External High Stone",
    "shortname": "gates.external.high.stone",
    "description": "Puerta externa alta de piedra."
  },
  {
    "name": "Gates External High Wood",
    "shortname": "gates.external.high.wood",
    "description": "Puerta externa alta de madera."
  },
  {
    "name": "Gears",
    "shortname": "gears",
    "description": "Engranajes. Componente vehicular."
  },
  {
    "name": "Generator Wind Scrap",
    "shortname": "generator.wind.scrap",
    "description": "Generador eólico de chatarra. Genera electricidad del viento."
  },
  {
    "name": "Granolabar",
    "shortname": "granolabar",
    "description": "Barra de granola. Comida chatarra."
  },
  {
    "name": "Green Berry",
    "shortname": "green.berry",
    "description": "Baya verde. Comida cruda y semilla."
  },
  {
    "name": "Grenade Beancan",
    "shortname": "grenade.beancan",
    "description": "Granada de lata de frijoles (artesanal). Daño bajo en área."
  },
  {
    "name": "Grenade F1",
    "shortname": "grenade.f1",
    "description": "Granada F1. Granada militar estándar."
  },
  {
    "name": "Grenade Flashbang",
    "shortname": "grenade.flashbang",
    "description": "Granada cegadora. Ciega y ensordece."
  },
  {
    "name": "Grenade Molotov",
    "shortname": "grenade.molotov",
    "description": "Cóctel molotov. Crea fuego en el área."
  },
  {
    "name": "Grenade Smoke",
    "shortname": "grenade.smoke",
    "description": "Granada de humo. Crea cobertura visual."
  },
  {
    "name": "Grub",
    "shortname": "grub",
    "description": "Gusano. Comida cruda baja en nutrición."
  },
  {
    "name": "Gun Water",
    "shortname": "gun.water",
    "description": "Pistola de agua. Arma cosmética (no letal)."
  },
  {
    "name": "Gunpowder",
    "shortname": "gunpowder",
    "description": "Pólvora. Componente de municiones y explosivos."
  },
  {
    "name": "Gunrack Horizontal",
    "shortname": "gunrack.horizontal",
    "description": "Estante de armas horizontal. Almacenamiento decorativo."
  },
  {
    "name": "Gunrack Single 1 Horizontal",
    "shortname": "gunrack.single.1.horizontal",
    "description": "Rack para una arma horizontal #1."
  },
  {
    "name": "Gunrack Single 2 Horizontal",
    "shortname": "gunrack.single.2.horizontal",
    "description": "Rack para una arma horizontal #2."
  },
  {
    "name": "Gunrack Single 3 Horizontal",
    "shortname": "gunrack.single.3.horizontal",
    "description": "Rack para una arma horizontal #3."
  },
  {
    "name": "Gunrack Stand",
    "shortname": "gunrack_stand",
    "description": "Rack vertical de pie para armas."
  },
  {
    "name": "Gunrack Tall Horizontal",
    "shortname": "gunrack_tall.horizontal",
    "description": "Rack alto horizontal para armas largas."
  },
  {
    "name": "Gunrack Wide Horizontal",
    "shortname": "gunrack_wide.horizontal",
    "description": "Rack ancho horizontal para armas."
  },
  {
    "name": "Guntrap",
    "shortname": "guntrap",
    "description": "Trampa de arma. Dispara automáticamente al entrar."
  },
  {
    "name": "Hab Armor",
    "shortname": "hab.armor",
    "description": "Armadura de HAB (Heavy Armor Battery). Armadura de alto HP."
  },
  {
    "name": "Hammer",
    "shortname": "hammer",
    "description": "Martillo. Herramienta/arma cuerpo a cuerpo."
  },
  {
    "name": "Hammer Salvaged",
    "shortname": "hammer.salvaged",
    "description": "Martillo de salvamento. Variante con materiales reciclados."
  },
  {
    "name": "Handcuffs",
    "shortname": "handcuffs",
    "description": "Esposas. Permiten atar/transportar prisioneros."
  },
  {
    "name": "Hat Beenie",
    "shortname": "hat.beenie",
    "description": "Gorro de lana. Cosmético."
  },
  {
    "name": "Hat Boonie",
    "shortname": "hat.boonie",
    "description": "Sombrero tipo boonie. Cosmético."
  },
  {
    "name": "Hat Candle",
    "shortname": "hat.candle",
    "description": "Sombrero con vela. Cosmético iluminado."
  },
  {
    "name": "Hat Cap",
    "shortname": "hat.cap",
    "description": "Gorra. Cosmético."
  },
  {
    "name": "Hat Miner",
    "shortname": "hat.miner",
    "description": "Casco de minero con luz. Cosmético iluminado."
  },
  {
    "name": "Hat Wolf",
    "shortname": "hat.wolf",
    "description": "Máscara/gorro de lobo. Cosmético."
  },
  {
    "name": "Hatchet",
    "shortname": "hatchet",
    "description": "Hacha pequeña. Herramienta de tala rápida."
  },
  {
    "name": "Hazmat Krieg",
    "shortname": "hazmat.krieg",
    "description": "Traje hazmat Krieg. Variante estética militar."
  },
  {
    "name": "Hazmatsuit",
    "shortname": "hazmatsuit",
    "description": "Traje hazmat. Protección contra radiación."
  },
  {
    "name": "Hazmatsuit Arcticsuit",
    "shortname": "hazmatsuit.arcticsuit",
    "description": "Hazmat ártico. Protección contra frío y radiación."
  },
  {
    "name": "Hazmatsuit Frontier",
    "shortname": "hazmatsuit.frontier",
    "description": "Hazmat frontier. Variante estética de frontera."
  },
  {
    "name": "Hazmatsuit Lumberjack",
    "shortname": "hazmatsuit.lumberjack",
    "description": "Hazmat leñador. Variante estética de leñador."
  },
  {
    "name": "Hazmatsuit Nomadsuit",
    "shortname": "hazmatsuit.nomadsuit",
    "description": "Hazmat nómada. Variante estética."
  },
  {
    "name": "Hazmatsuit Pilot",
    "shortname": "hazmatsuit.pilot",
    "description": "Hazmat piloto. Variante estética de piloto."
  },
  {
    "name": "Hazmatsuit Spacesuit",
    "shortname": "hazmatsuit.spacesuit",
    "description": "Hazmat traje espacial. Variante cosmica."
  },
  {
    "name": "Hazmatsuit Scientist",
    "shortname": "hazmatsuit_scientist",
    "description": "Traje de científico. Prenda usada por NPCs y jugadores."
  },
  {
    "name": "Hazmatsuit Scientist Peacekeeper",
    "shortname": "hazmatsuit_scientist_peacekeeper",
    "description": "Traje de científico pacificador. Variante NPC."
  },
  {
    "name": "Healingtea",
    "shortname": "healingtea",
    "description": "Té curativo. Cura salud y proporciona hidratación."
  },
  {
    "name": "Healingtea Advanced",
    "shortname": "healingtea.advanced",
    "description": "Té curativo avanzado. Mejor efecto."
  },
  {
    "name": "Healingtea Pure",
    "shortname": "healingtea.pure",
    "description": "Té curativo puro. Máximo efecto de curación."
  },
  {
    "name": "Heavy Plate Helmet",
    "shortname": "heavy.plate.helmet",
    "description": "Casco de placa pesada. Armadura de cabeza de alto HP."
  },
  {
    "name": "Heavy Plate Jacket",
    "shortname": "heavy.plate.jacket",
    "description": "Chaqueta de placa pesada. Torso de alto HP."
  },
  {
    "name": "Heavy Plate Pants",
    "shortname": "heavy.plate.pants",
    "description": "Pantalones de placa pesada. Piernas de alto HP."
  },
  {
    "name": "Hitchtroughcombo",
    "shortname": "hitchtroughcombo",
    "description": "Combinación de abrevadero y rampa para caballos."
  },
  {
    "name": "HMLMG",
    "shortname": "hmlmg",
    "description": "HMLMG (Heavy Machine Gun Light). Ametralladora pesada montable."
  },
  {
    "name": "Homingmissile Launcher",
    "shortname": "homingmissile.launcher",
    "description": "Lanzador de misil teledirigido."
  },
  {
    "name": "Hoodie",
    "shortname": "hoodie",
    "description": "Sudadera con capucha. Ropa de torso."
  },
  {
    "name": "Horse Armor Roadsign",
    "shortname": "horse.armor.roadsign",
    "description": "Armadura de caballo hecha con letreros de tráfico. Protección media."
  },
  {
    "name": "Horse Armor Wood",
    "shortname": "horse.armor.wood",
    "description": "Armadura de caballo de madera. Protección baja."
  },
  {
    "name": "Horse Costume",
    "shortname": "horse.costume",
    "description": "Disfraz de caballo. Cosmético para jugadores."
  },
  {
    "name": "Horse Saddle",
    "shortname": "horse.saddle",
    "description": "Silla de montar estándar. Permite cabalgar."
  },
  {
    "name": "Horse Saddle Double",
    "shortname": "horse.saddle.double",
    "description": "Silla doble. Para dos jinetes."
  },
  {
    "name": "Horse Saddlebag",
    "shortname": "horse.saddlebag",
    "description": "Bolsa de silla. Almacenamiento para caballo."
  },
  {
    "name": "Horse Shoes Advanced",
    "shortname": "horse.shoes.advanced",
    "description": "Herraduras avanzadas. Mejora rendimiento."
  },
  {
    "name": "Horse Shoes Basic",
    "shortname": "horse.shoes.basic",
    "description": "Herraduras básicas."
  },
  {
    "name": "Horsedung",
    "shortname": "horsedung",
    "description": "Estiércol de caballo. Fertilizante/composta."
  },
  {
    "name": "Horsemeat Cooked",
    "shortname": "horsemeat.cooked",
    "description": "Carne de caballo cocida. Comida."
  },
  {
    "name": "Horsemeat Raw",
    "shortname": "horsemeat.raw",
    "description": "Carne de caballo cruda."
  },
  {
    "name": "Hosetool",
    "shortname": "hosetool",
    "description": "Herramienta de manguera. Para sistema de fluidos."
  },
  {
    "name": "Hq Metal Ore",
    "shortname": "hq.metal.ore",
    "description": "Mineral de metal de alta calidad. Recurso refinado."
  },
  {
    "name": "Humanmeat Cooked",
    "shortname": "humanmeat.cooked",
    "description": "Carne humana cocida. Comida con penalización moral en algunos servidores."
  },
  {
    "name": "Humanmeat Raw",
    "shortname": "humanmeat.raw",
    "description": "Carne humana cruda. Riesgo de intoxicación."
  },
  {
    "name": "Huntingtrophylarge",
    "shortname": "huntingtrophylarge",
    "description": "Trofeo de caza grande. Decoración."
  },
  {
    "name": "Huntingtrophysmall",
    "shortname": "huntingtrophysmall",
    "description": "Trofeo de caza pequeño. Decoración."
  },
  {
    "name": "Icepick Salvaged",
    "shortname": "icepick.salvaged",
    "description": "Pico de hielo salvado. Herramienta."
  },
  {
    "name": "Industrial Combiner",
    "shortname": "industrial.combiner",
    "description": "Combinador industrial. Para sistema eléctrico avanzado."
  },
  {
    "name": "Industrial Conveyor",
    "shortname": "industrial.conveyor",
    "description": "Transportador industrial. Mueve items automáticamente."
  },
  {
    "name": "Industrial Crafter",
    "shortname": "industrial.crafter",
    "description": "Crafter industrial. Crafteo automático."
  },
  {
    "name": "Industrial Splitter",
    "shortname": "industrial.splitter",
    "description": "Divisor industrial. Para fluidos/electricidad."
  },
  {
    "name": "Industrial Wall Light",
    "shortname": "industrial.wall.light",
    "description": "Luz industrial de pared."
  },
  {
    "name": "Industrial Wall Light Blue",
    "shortname": "industrial.wall.light.blue",
    "description": "Luz industrial azul."
  },
  {
    "name": "Industrial Wall Light Green",
    "shortname": "industrial.wall.light.green",
    "description": "Luz industrial verde."
  },
  {
    "name": "Industrial Wall Light Red",
    "shortname": "industrial.wall.light.red",
    "description": "Luz industrial roja."
  },
  {
    "name": "Innertube",
    "shortname": "innertube",
    "description": "Cámara de neumático (inflable). Flotador decorativo."
  },
  {
    "name": "Jacket",
    "shortname": "jacket",
    "description": "Chaqueta. Ropa de torso."
  },
  {
    "name": "Krieg Storage Horizontal",
    "shortname": "krieg.storage.horizontal",
    "description": "Almacenamiento horizontal Krieg. Caja estética militar."
  },
  {
    "name": "Krieg Storage Vertical",
    "shortname": "krieg.storage.vertical",
    "description": "Almacenamiento vertical Krieg."
  },
  {
    "name": "Kriegbackpack",
    "shortname": "kriegbackpack",
    "description": "Mochila Krieg. Variante militar con más espacio."
  },
  {
    "name": "Ladder Wooden Wall",
    "shortname": "ladder.wooden.wall",
    "description": "Escalera de pared de madera."
  },
  {
    "name": "Lantern",
    "shortname": "lantern",
    "description": "Linterna/farol. Luz portátil."
  },
  {
    "name": "Largebackpack",
    "shortname": "largebackpack",
    "description": "Mochila grande. Almacenamiento wearable."
  },
  {
    "name": "Largemedkit",
    "shortname": "largemedkit",
    "description": "Botiquín médico grande. Cura más salud que el pequeño."
  },
  {
    "name": "Leather",
    "shortname": "leather",
    "description": "Cuero. Material de crafteo."
  },
  {
    "name": "LMG M249",
    "shortname": "lmg.m249",
    "description": "LMG M249. Ametralladora ligera de gran capacidad."
  },
  {
    "name": "Lock Code",
    "shortname": "lock.code",
    "description": "Cerradura de código. Protege puertas/armarios."
  },
  {
    "name": "Lock Code A Pilot",
    "shortname": "lock.code.a.pilot",
    "description": "Cerradura de código variante piloto."
  },
  {
    "name": "Lock Key",
    "shortname": "lock.key",
    "description": "Cerradura con llave. Protege con llave física."
  },
  {
    "name": "Locker",
    "shortname": "locker",
    "description": "Locker. Caja de almacenamiento."
  },
  {
    "name": "Longsword",
    "shortname": "longsword",
    "description": "Espada larga. Arma cuerpo a cuerpo de gran daño."
  },
  {
    "name": "Lowgradefuel",
    "shortname": "lowgradefuel",
    "description": "Combustible de baja calidad. Recurso para generador."
  },
  {
    "name": "Lumberjack Hoodie",
    "shortname": "lumberjack hoodie",
    "description": "Sudadera de leñador. Ropa estética."
  },
  {
    "name": "Lumberjack Hatchet",
    "shortname": "lumberjack.hatchet",
    "description": "Hacha de leñador. Variante cosmética."
  },
  {
    "name": "Lumberjack Pickaxe",
    "shortname": "lumberjack.pickaxe",
    "description": "Pico de leñador. Variante cosmética."
  },
  {
    "name": "Mace",
    "shortname": "mace",
    "description": "Maza. Arma cuerpo a cuerpo contundente."
  },
  {
    "name": "Machete",
    "shortname": "machete",
    "description": "Machete. Arma/herramienta. Sirve para cosechar cactus y plantas."
  },
  {
    "name": "Mailbox",
    "shortname": "mailbox",
    "description": "Buzón de correo. Decorativo."
  },
  {
    "name": "Mannequin",
    "shortname": "mannequin",
    "description": "Maniquí. Permite mostrar ropa/armadura."
  },
  {
    "name": "Mask Balaclava",
    "shortname": "mask.balaclava",
    "description": "Pasamontañas. Mínimo cosmético/armadura facial."
  },
  {
    "name": "Mask Bandana",
    "shortname": "mask.bandana",
    "description": "Bandana. Cosmético facial."
  },
  {
    "name": "Maxhealthtea",
    "shortname": "maxhealthtea",
    "description": "Té de salud máxima. Sube temporalmente HP máximo."
  },
  {
    "name": "Maxhealthtea Advanced",
    "shortname": "maxhealthtea.advanced",
    "description": "Té de salud máxima avanzado."
  },
  {
    "name": "Maxhealthtea Pure",
    "shortname": "maxhealthtea.pure",
    "description": "Té de salud máxima puro. Mayor efecto."
  },
  {
    "name": "Meat Boar",
    "shortname": "meat.boar",
    "description": "Carne de jabalí cruda. Comida con riesgo de intoxicación."
  },
  {
    "name": "Meat Pork Cooked",
    "shortname": "meat.pork.cooked",
    "description": "Carne de cerdo cocida. Comida."
  },
  {
    "name": "Metal Detector",
    "shortname": "metal.detector",
    "description": "Detector de metal. Detecta objetos metálicos enterrados."
  },
  {
    "name": "Metal Facemask",
    "shortname": "metal.facemask",
    "description": "Máscara metálica. Armadura facial media."
  },
  {
    "name": "Metal Facemask Icemask",
    "shortname": "metal.facemask.icemask",
    "description": "Máscara metálica con hielo. Variante con bufanda."
  },
  {
    "name": "Metal Fragments",
    "shortname": "metal.fragments",
    "description": "Fragmentos de metal. Material de crafteo básico."
  },
  {
    "name": "Metal Ore",
    "shortname": "metal.ore",
    "description": "Mineral de metal. Recurso para fundir."
  },
  {
    "name": "Metal Plate Torso",
    "shortname": "metal.plate.torso",
    "description": "Placa de metal para torso. Armadura."
  },
  {
    "name": "Metal Plate Torso Icevest",
    "shortname": "metal.plate.torso.icevest",
    "description": "Chaleco de metal con hielo. Variante con protección fría."
  },
  {
    "name": "Metal Refined",
    "shortname": "metal.refined",
    "description": "Metal refinado. Material de alto nivel."
  },
  {
    "name": "Metalblade",
    "shortname": "metalblade",
    "description": "Cuchilla de metal. Material de crafteo."
  },
  {
    "name": "Metalpipe",
    "shortname": "metalpipe",
    "description": "Tubo de metal. Material de crafteo."
  },
  {
    "name": "Metalspring",
    "shortname": "metalspring",
    "description": "Resorte de metal. Material de crafteo."
  },
  {
    "name": "Military Flamethrower",
    "shortname": "military flamethrower",
    "description": "Lanzallamas militar. Versión militar del lanzallamas."
  },
  {
    "name": "Minecart Planter",
    "shortname": "minecart.planter",
    "description": "Vagoneta usada como maceta. Decorativa."
  },
  {
    "name": "Minigun",
    "shortname": "minigun",
    "description": "Minigun. Ametralladora de cadencia extrema."
  },
  {
    "name": "Mixingtable",
    "shortname": "mixingtable",
    "description": "Mesa de mezcla. Craftea mezclas/combos de items."
  },
  {
    "name": "Modularcarlift",
    "shortname": "modularcarlift",
    "description": "Elevador modular de coche. Plataforma elevadora para vehículos."
  },
  {
    "name": "Multiplegrenadelauncher",
    "shortname": "multiplegrenadelauncher",
    "description": "Lanzagranadas múltiple. Dispara granadas en salva."
  },
  {
    "name": "Mushroom",
    "shortname": "mushroom",
    "description": "Hongo. Comida cruda; algunos efectos especiales."
  },
  {
    "name": "Nightvisiongoggles",
    "shortname": "nightvisiongoggles",
    "description": "Gafas de visión nocturna. Permiten ver en la oscuridad."
  },
  {
    "name": "Note",
    "shortname": "note",
    "description": "Nota. Papel para escribir mensajes."
  },
  {
    "name": "Oretea",
    "shortname": "oretea",
    "description": "Té de ore (mineral). Recolecta más recursos."
  },
  {
    "name": "Oretea Advanced",
    "shortname": "oretea.advanced",
    "description": "Té de ore avanzado."
  },
  {
    "name": "Oretea Pure",
    "shortname": "oretea.pure",
    "description": "Té de ore puro. Máxima recolección."
  },
  {
    "name": "Paddle",
    "shortname": "paddle",
    "description": "Remo. Decorativo."
  },
  {
    "name": "Paddlingpool",
    "shortname": "paddlingpool",
    "description": "Piscina inflable para niños. Decorativa."
  },
  {
    "name": "Pants",
    "shortname": "pants",
    "description": "Pantalones. Ropa de piernas."
  },
  {
    "name": "Pants Shorts",
    "shortname": "pants.shorts",
    "description": "Pantalones cortos. Cosmético."
  },
  {
    "name": "Parachute",
    "shortname": "parachute",
    "description": "Paracaídas. Desciende suavemente desde altura."
  },
  {
    "name": "Partyhat",
    "shortname": "partyhat",
    "description": "Sombrero de fiesta. Cosmético."
  },
  {
    "name": "Pickaxe",
    "shortname": "pickaxe",
    "description": "Pico. Herramienta básica de minería."
  },
  {
    "name": "Pilot Hazmat Box Wooden",
    "shortname": "pilot.hazmat.box.wooden",
    "description": "Caja de madera con hazmat de piloto. Item especial."
  },
  {
    "name": "Pipetool",
    "shortname": "pipetool",
    "description": "Herramienta de tubería. Para construir sistema de fluidos."
  },
  {
    "name": "Pistol Eoka",
    "shortname": "pistol.eoka",
    "description": "Pistola Eoka. Pistola casera primitiva."
  },
  {
    "name": "Pistol M92",
    "shortname": "pistol.m92",
    "description": "Pistola M92. Pistola semiautomática."
  },
  {
    "name": "Pistol Nailgun",
    "shortname": "pistol.nailgun",
    "description": "Pistola de clavos (nailgun). Arma cuerpo a cuerpo que dispara clavos."
  },
  {
    "name": "Pistol Prototype17",
    "shortname": "pistol.prototype17",
    "description": "Prototipo 17. Pistola experimental de alto daño."
  },
  {
    "name": "Pistol Python",
    "shortname": "pistol.python",
    "description": "Revólver Python. Arma de fuego poderosa."
  },
  {
    "name": "Pistol Revolver",
    "shortname": "pistol.revolver",
    "description": "Revólver estándar."
  },
  {
    "name": "Pistol Semiauto",
    "shortname": "pistol.semiauto",
    "description": "Pistola semiautomática estándar."
  },
  {
    "name": "Pistol Semiauto A M15",
    "shortname": "pistol.semiauto.a.m15",
    "description": "Pistola semiautomática variante M15."
  },
  {
    "name": "Pistol Water",
    "shortname": "pistol.water",
    "description": "Pistola de agua. Cosmética."
  },
  {
    "name": "Piston1",
    "shortname": "piston1",
    "description": "Pistón nivel 1. Componente vehicular."
  },
  {
    "name": "Piston2",
    "shortname": "piston2",
    "description": "Pistón nivel 2. Componente vehicular."
  },
  {
    "name": "Piston3",
    "shortname": "piston3",
    "description": "Pistón nivel 3. Componente vehicular."
  },
  {
    "name": "Planter Large",
    "shortname": "planter.large",
    "description": "Maceta grande. Para plantar cultivos."
  },
  {
    "name": "Planter Small",
    "shortname": "planter.small",
    "description": "Maceta pequeña."
  },
  {
    "name": "Planter Triangle",
    "shortname": "planter.triangle",
    "description": "Maceta triangular."
  },
  {
    "name": "Plantfiber",
    "shortname": "plantfiber",
    "description": "Fibra vegetal. Material básico para crafteo (cuerda, tela)."
  },
  {
    "name": "Potato",
    "shortname": "potato",
    "description": "Papa. Comida cruda y semilla."
  },
  {
    "name": "Powered Water Purifier",
    "shortname": "powered.water.purifier",
    "description": "Purificador de agua eléctrico. Convierte agua salada en potable."
  },
  {
    "name": "Prisonerhood",
    "shortname": "prisonerhood",
    "description": "Capucha de prisionero. Cosmético."
  },
  {
    "name": "Propanetank",
    "shortname": "propanetank",
    "description": "Tanque de propano. Combustible para horno grande."
  },
  {
    "name": "Pumpkin",
    "shortname": "pumpkin",
    "description": "Calabaza. Comida y semilla."
  },
  {
    "name": "Radiationresisttea",
    "shortname": "radiationresisttea",
    "description": "Té anti-radiación. Reduce acumulación de radiación."
  },
  {
    "name": "Radiationresisttea Advanced",
    "shortname": "radiationresisttea.advanced",
    "description": "Té anti-radiación avanzado."
  },
  {
    "name": "Radiationresisttea Pure",
    "shortname": "radiationresisttea.pure",
    "description": "Té anti-radiación puro. Máxima protección."
  },
  {
    "name": "Rail Road Planter",
    "shortname": "rail.road.planter",
    "description": "Jardinera para vía de tren. Decorativa."
  },
  {
    "name": "Red Berry",
    "shortname": "red.berry",
    "description": "Baya roja. Comida y semilla."
  },
  {
    "name": "Research Table",
    "shortname": "research.table",
    "description": "Mesa de investigación. Desbloquea planos y recetas de crafteo."
  },
  {
    "name": "Revolver Hc",
    "shortname": "revolver.hc",
    "description": "Revólver HC (High Capacity). Revólver de mayor capacidad."
  },
  {
    "name": "RF Detonator",
    "shortname": "rf.detonator",
    "description": "Detonador por radio frecuencia. Detona explosivos remotamente."
  },
  {
    "name": "RF Pager",
    "shortname": "rf_pager",
    "description": "Pager RF. Notificación RF portable."
  },
  {
    "name": "Rifle AK",
    "shortname": "rifle.ak",
    "description": "Rifle AK. Rifle de asalto automático."
  },
  {
    "name": "Rifle AK Ice",
    "shortname": "rifle.ak.ice",
    "description": "Rifle AK con variante de hielo (skin)."
  },
  {
    "name": "Rifle Bolt",
    "shortname": "rifle.bolt",
    "description": "Rifle de cerrojo. Rifle de precisión."
  },
  {
    "name": "Rifle L96",
    "shortname": "rifle.l96",
    "description": "Rifle L96. Rifle sniper de alto daño."
  },
  {
    "name": "Rifle LR300",
    "shortname": "rifle.lr300",
    "description": "Rifle LR300. Rifle de asalto."
  },
  {
    "name": "Rifle LR300 Space",
    "shortname": "rifle.lr300.space",
    "description": "Rifle LR300 variante espacial."
  },
  {
    "name": "Rifle M39",
    "shortname": "rifle.m39",
    "description": "Rifle M39. Rifle semiautomático de cerrojo."
  },
  {
    "name": "Rifle Semiauto",
    "shortname": "rifle.semiauto",
    "description": "Rifle semiautomático. Rifle estándar."
  },
  {
    "name": "Rifle SKS",
    "shortname": "rifle.sks",
    "description": "Rifle SKS. Rifle semiautomático de fuego rápido."
  },
  {
    "name": "Riflebody",
    "shortname": "riflebody",
    "description": "Cuerpo de rifle. Componente de crafteo de armas."
  },
  {
    "name": "Riot Helmet",
    "shortname": "riot.helmet",
    "description": "Casco antidisturbios. Armadura de cabeza de alto HP."
  },
  {
    "name": "Roadsign Gloves",
    "shortname": "roadsign.gloves",
    "description": "Guantes de letrero. Armadura de manos."
  },
  {
    "name": "Roadsign Jacket",
    "shortname": "roadsign.jacket",
    "description": "Chaqueta de letrero. Armadura de torso media-alta."
  },
  {
    "name": "Roadsign Kilt",
    "shortname": "roadsign.kilt",
    "description": "Falda de letrero. Armadura de piernas."
  },
  {
    "name": "Roadsigns",
    "shortname": "roadsigns",
    "description": "Letreros de carretera. Material para craftear armaduras."
  },
  {
    "name": "Rock",
    "shortname": "rock",
    "description": "Roca. Recurso básico; se rompe con pico."
  },
  {
    "name": "Rocket Launcher",
    "shortname": "rocket.launcher",
    "description": "Lanzacohetes. Arma anti-blindaje."
  },
  {
    "name": "Rocket Launcher RPG7",
    "shortname": "rocket.launcher.rpg7",
    "description": "Lanzacohetes RPG7. Variante del lanzacohetes."
  },
  {
    "name": "Rockingchair",
    "shortname": "rockingchair",
    "description": "Silla mecedora. Mobiliario."
  },
  {
    "name": "Rockingchair Rockingchair2",
    "shortname": "rockingchair.rockingchair2",
    "description": "Silla mecedora variante 2."
  },
  {
    "name": "Rockingchair Rockingchair3",
    "shortname": "rockingchair.rockingchair3",
    "description": "Silla mecedora variante 3."
  },
  {
    "name": "Rope",
    "shortname": "rope",
    "description": "Cuerda. Material de crafteo (arneses, herramientas)."
  },
  {
    "name": "Rug",
    "shortname": "rug",
    "description": "Alfombra. Decoración de piso."
  },
  {
    "name": "Rug Bear",
    "shortname": "rug.bear",
    "description": "Alfombra de oso. Decoración."
  },
  {
    "name": "Salvaged Cleaver",
    "shortname": "salvaged.cleaver",
    "description": "Cuchilla de salvamento. Arma cuerpo a cuerpo."
  },
  {
    "name": "Salvaged Sword",
    "shortname": "salvaged.sword",
    "description": "Espada de salvamento. Arma cuerpo a cuerpo."
  },
  {
    "name": "Samsite",
    "shortname": "samsite",
    "description": "Sitio SAM. Sistema de defensa antiaérea."
  },
  {
    "name": "Scientistsuit Heavy",
    "shortname": "scientistsuit_heavy",
    "description": "Traje pesado de científico. Variante NPC/cosmético."
  },
  {
    "name": "Scrap",
    "shortname": "scrap",
    "description": "Chatarra. Material de crafteo."
  },
  {
    "name": "Scraptea",
    "shortname": "scraptea",
    "description": "Té de chatarra. Aumenta recolección de chatarra."
  },
  {
    "name": "Scraptea Advanced",
    "shortname": "scraptea.advanced",
    "description": "Té de chatarra avanzado."
  },
  {
    "name": "Scraptea Pure",
    "shortname": "scraptea.pure",
    "description": "Té de chatarra puro. Máxima recolección."
  },
  {
    "name": "Searchlight",
    "shortname": "searchlight",
    "description": "Reflector de búsqueda. Luz giratoria para defensa/vigilancia."
  },
  {
    "name": "Seed Blue Berry",
    "shortname": "seed.blue.berry",
    "description": "Semilla de arándano. Para plantar."
  },
  {
    "name": "Seed Corn",
    "shortname": "seed.corn",
    "description": "Semilla de maíz."
  },
  {
    "name": "Seed Green Berry",
    "shortname": "seed.green.berry",
    "description": "Semilla de baya verde."
  },
  {
    "name": "Seed Hemp",
    "shortname": "seed.hemp",
    "description": "Semilla de cáñamo. Para cultivar cáñamo (fibra/aceite)."
  },
  {
    "name": "Seed Potato",
    "shortname": "seed.potato",
    "description": "Semilla de papa."
  },
  {
    "name": "Seed Pumpkin",
    "shortname": "seed.pumpkin",
    "description": "Semilla de calabaza."
  },
  {
    "name": "Seed Red Berry",
    "shortname": "seed.red.berry",
    "description": "Semilla de baya roja."
  },
  {
    "name": "Seed White Berry",
    "shortname": "seed.white.berry",
    "description": "Semilla de baya blanca."
  },
  {
    "name": "Seed Yellow Berry",
    "shortname": "seed.yellow.berry",
    "description": "Semilla de baya amarilla."
  },
  {
    "name": "Semibody",
    "shortname": "semibody",
    "description": "Cuerpo de pistola (semi-body). Componente de armas."
  },
  {
    "name": "Sewingkit",
    "shortname": "sewingkit",
    "description": "Kit de costura. Crea ropa a partir de tela."
  },
  {
    "name": "Sheetmetal",
    "shortname": "sheetmetal",
    "description": "Chapa de metal. Material de construcción/decoración."
  },
  {
    "name": "Shelves",
    "shortname": "shelves",
    "description": "Estantes. Mobiliario de almacenamiento."
  },
  {
    "name": "Shirt Collared",
    "shortname": "shirt.collared",
    "description": "Camisa con cuello. Ropa de torso."
  },
  {
    "name": "Shirt Tanktop",
    "shortname": "shirt.tanktop",
    "description": "Camiseta sin mangas. Cosmético."
  },
  {
    "name": "Shoes Boots",
    "shortname": "shoes.boots",
    "description": "Botas. Calzado estándar."
  },
  {
    "name": "Shotgun Double",
    "shortname": "shotgun.double",
    "description": "Escopeta doble (de dos cañones)."
  },
  {
    "name": "Shotgun M4",
    "shortname": "shotgun.m4",
    "description": "Escopeta M4. Escopeta de bombeo."
  },
  {
    "name": "Shotgun Pump",
    "shortname": "shotgun.pump",
    "description": "Escopeta de bombeo estándar."
  },
  {
    "name": "Shotgun SPAS12",
    "shortname": "shotgun.spas12",
    "description": "Escopeta SPAS-12. Escopeta semiautomática."
  },
  {
    "name": "Shotgun Waterpipe",
    "shortname": "shotgun.waterpipe",
    "description": "Escopeta de tubería. Escopeta casera primitiva."
  },
  {
    "name": "Shutter Metal Embrasure A",
    "shortname": "shutter.metal.embrasure.a",
    "description": "Persiana de metal con tronera variante A."
  },
  {
    "name": "Shutter Metal Embrasure B",
    "shortname": "shutter.metal.embrasure.b",
    "description": "Persiana de metal con tronera variante B."
  },
  {
    "name": "Shutter Wood A",
    "shortname": "shutter.wood.a",
    "description": "Persiana de madera variante A."
  },
  {
    "name": "Skull Human",
    "shortname": "skull.human",
    "description": "Cráneo humano. Decoración/troféu."
  },
  {
    "name": "Skull Wolf",
    "shortname": "skull.wolf",
    "description": "Cráneo de lobo. Decoración."
  },
  {
    "name": "Sleepingbag",
    "shortname": "sleepingbag",
    "description": "Bolsa de dormir. Punto de reaparición portátil."
  },
  {
    "name": "Small Oil Refinery",
    "shortname": "small.oil.refinery",
    "description": "Refinería de petróleo pequeña. Convierte crudo en diésel/lowgrade."
  },
  {
    "name": "Smallbackpack",
    "shortname": "smallbackpack",
    "description": "Mochila pequeña. Almacenamiento wearable."
  },
  {
    "name": "Smallwaterbottle",
    "shortname": "smallwaterbottle",
    "description": "Botella de agua pequeña. Recurso líquido."
  },
  {
    "name": "SMG 2",
    "shortname": "smg.2",
    "description": "SMG personalizada (Custom SMG). Arma automática cuerpo a cuerpo."
  },
  {
    "name": "SMG MP5",
    "shortname": "smg.mp5",
    "description": "SMG MP5. Subfusil con ráfaga controlada."
  },
  {
    "name": "SMG Thompson",
    "shortname": "smg.thompson",
    "description": "SMG Thompson. Subfusil de alta cadencia."
  },
  {
    "name": "Smgbody",
    "shortname": "smgbody",
    "description": "Cuerpo de SMG. Componente de crafteo."
  },
  {
    "name": "Sparkplug1",
    "shortname": "sparkplug1",
    "description": "Bujía nivel 1. Componente vehicular."
  },
  {
    "name": "Sparkplug2",
    "shortname": "sparkplug2",
    "description": "Bujía nivel 2."
  },
  {
    "name": "Sparkplug3",
    "shortname": "sparkplug3",
    "description": "Bujía nivel 3."
  },
  {
    "name": "Spear Stone",
    "shortname": "spear.stone",
    "description": "Lanza con punta de piedra."
  },
  {
    "name": "Spear Wooden",
    "shortname": "spear.wooden",
    "description": "Lanza de madera. Arma cuerpo a cuerpo."
  },
  {
    "name": "Speargun",
    "shortname": "speargun",
    "description": "Pistola de arpón. Arma submarina."
  },
  {
    "name": "Speargun Spear",
    "shortname": "speargun.spear",
    "description": "Arpón de repuesto para speargun."
  },
  {
    "name": "Spikes Floor",
    "shortname": "spikes.floor",
    "description": "Púas de piso. Trampa que daña al pisarla."
  },
  {
    "name": "Spraycan",
    "shortname": "spraycan",
    "description": "Aerosol de pintura. Permite pintar señalizaciones."
  },
  {
    "name": "Stash Small",
    "shortname": "stash.small",
    "description": "Escondite pequeño. Caja enterrable oculta."
  },
  {
    "name": "Stone Pickaxe",
    "shortname": "stone.pickaxe",
    "description": "Pico de piedra. Herramienta inicial de minería."
  },
  {
    "name": "Stonehatchet",
    "shortname": "stonehatchet",
    "description": "Hacha de piedra. Herramienta inicial de tala."
  },
  {
    "name": "Stones",
    "shortname": "stones",
    "description": "Piedras. Recurso básico / proyectil."
  },
  {
    "name": "Storage Monitor",
    "shortname": "storage.monitor",
    "description": "Monitor de almacenamiento. Muestra inventario de cajas conectadas."
  },
  {
    "name": "Storage Barrel B",
    "shortname": "storage_barrel_b",
    "description": "Barril de almacenamiento variante B."
  },
  {
    "name": "Storage Barrel C",
    "shortname": "storage_barrel_c",
    "description": "Barril de almacenamiento variante C."
  },
  {
    "name": "Storageadaptor",
    "shortname": "storageadaptor",
    "description": "Adaptador de almacenamiento. Conecta sistemas de almacenamiento."
  },
  {
    "name": "Submarine Torpedo Straight",
    "shortname": "submarine.torpedo.straight",
    "description": "Torpedo recto de submarino. Munición pesada submarina."
  },
  {
    "name": "Sulfur",
    "shortname": "sulfur",
    "description": "Azufre. Material para explosivos."
  },
  {
    "name": "Sulfur Ore",
    "shortname": "sulfur.ore",
    "description": "Mineral de azufre. Recurso bruto."
  },
  {
    "name": "Sunglasses",
    "shortname": "sunglasses",
    "description": "Gafas de sol. Cosmético."
  },
  {
    "name": "Supply Signal",
    "shortname": "supply.signal",
    "description": "Señal de suministro. Llaman un drop aéreo de suministros."
  },
  {
    "name": "Syringe Medical",
    "shortname": "syringe.medical",
    "description": "Jeringa médica. Cura salud."
  },
  {
    "name": "T1 SMG",
    "shortname": "t1_smg",
    "description": "SMG tier 1. Subfusil básico."
  },
  {
    "name": "Table",
    "shortname": "table",
    "description": "Mesa. Mobiliario."
  },
  {
    "name": "Tactical Gloves",
    "shortname": "tactical.gloves",
    "description": "Guantes tácticos. Armadura de manos."
  },
  {
    "name": "Target Reactive",
    "shortname": "target.reactive",
    "description": "Diana reactiva. Mide disparos."
  },
  {
    "name": "Targeting Computer",
    "shortname": "targeting.computer",
    "description": "Computadora de tiro. Mejora precisión de torretas."
  },
  {
    "name": "Tarp",
    "shortname": "tarp",
    "description": "Lona. Material/decoración."
  },
  {
    "name": "Techparts",
    "shortname": "techparts",
    "description": "Partes técnicas. Material de crafteo avanzado."
  },
  {
    "name": "Tool Binoculars",
    "shortname": "tool.binoculars",
    "description": "Binoculares. Zoom visual de largo alcance."
  },
  {
    "name": "Torch",
    "shortname": "torch",
    "description": "Antorcha. Luz portátil."
  },
  {
    "name": "Torchholder",
    "shortname": "torchholder",
    "description": "Soporte de antorcha. Coloca antorcha en pared."
  },
  {
    "name": "Trap Bear",
    "shortname": "trap.bear",
    "description": "Trampa de oso. Atrapa animales y jugadores."
  },
  {
    "name": "Trap Landmine",
    "shortname": "trap.landmine",
    "description": "Mina terrestre. Daño por explosión al pisarla."
  },
  {
    "name": "Triangle Rail Road Planter",
    "shortname": "triangle.rail.road.planter",
    "description": "Jardinera triangular para vía."
  },
  {
    "name": "Tshirt",
    "shortname": "tshirt",
    "description": "Camiseta. Ropa de torso."
  },
  {
    "name": "Tshirt Long",
    "shortname": "tshirt.long",
    "description": "Camiseta manga larga. Cosmético."
  },
  {
    "name": "Tunalight",
    "shortname": "tunalight",
    "description": "Linterna hecha con lata de atún. Luz artesanal."
  },
  {
    "name": "Valve1",
    "shortname": "valve1",
    "description": "Válvula nivel 1. Componente vehicular."
  },
  {
    "name": "Valve2",
    "shortname": "valve2",
    "description": "Válvula nivel 2."
  },
  {
    "name": "Valve3",
    "shortname": "valve3",
    "description": "Válvula nivel 3."
  },
  {
    "name": "Vehicle 1mod Cockpit",
    "shortname": "vehicle.1mod.cockpit",
    "description": "Cabina modular de vehículo nivel 1."
  },
  {
    "name": "Vehicle 1mod Cockpit Armored",
    "shortname": "vehicle.1mod.cockpit.armored",
    "description": "Cabina modular blindada."
  },
  {
    "name": "Vehicle 1mod Cockpit With Engine",
    "shortname": "vehicle.1mod.cockpit.with.engine",
    "description": "Cabina modular con motor."
  },
  {
    "name": "Vehicle 1mod Engine",
    "shortname": "vehicle.1mod.engine",
    "description": "Motor modular de vehículo."
  },
  {
    "name": "Vehicle 1mod Flatbed",
    "shortname": "vehicle.1mod.flatbed",
    "description": "Plataforma modular plana."
  },
  {
    "name": "Vehicle 1mod Passengers Armored",
    "shortname": "vehicle.1mod.passengers.armored",
    "description": "Módulo de pasajeros blindado."
  },
  {
    "name": "Vehicle 1mod Rear Seats",
    "shortname": "vehicle.1mod.rear.seats",
    "description": "Asientos traseros modulares."
  },
  {
    "name": "Vehicle 1mod Storage",
    "shortname": "vehicle.1mod.storage",
    "description": "Almacenamiento modular."
  },
  {
    "name": "Vehicle 1mod Taxi",
    "shortname": "vehicle.1mod.taxi",
    "description": "Módulo taxi (asientos frontales)."
  },
  {
    "name": "Vehicle 2mod Camper",
    "shortname": "vehicle.2mod.camper",
    "description": "Módulo camper (caravana) para vehículo."
  },
  {
    "name": "Vehicle 2mod Flatbed",
    "shortname": "vehicle.2mod.flatbed",
    "description": "Plataforma plana de vehículo (variante 2 módulos)."
  },
  {
    "name": "Vehicle 2mod Fuel Tank",
    "shortname": "vehicle.2mod.fuel.tank",
    "description": "Tanque de combustible para vehículo."
  },
  {
    "name": "Vehicle 2mod Passengers",
    "shortname": "vehicle.2mod.passengers",
    "description": "Módulo de pasajeros."
  },
  {
    "name": "Vending Machine",
    "shortname": "vending.machine",
    "description": "Máquina expendedora. Vende items a jugadores por monedas."
  },
  {
    "name": "Wall External High",
    "shortname": "wall.external.high",
    "description": "Pared externa alta genérica."
  },
  {
    "name": "Wall External High Adobe",
    "shortname": "wall.external.high.adobe",
    "description": "Pared externa alta de adobe."
  },
  {
    "name": "Wall External High Legacy",
    "shortname": "wall.external.high.legacy",
    "description": "Pared externa alta legacy."
  },
  {
    "name": "Wall External High Stone",
    "shortname": "wall.external.high.stone",
    "description": "Pared externa alta de piedra."
  },
  {
    "name": "Wall Frame Cell",
    "shortname": "wall.frame.cell",
    "description": "Marco de pared con reja."
  },
  {
    "name": "Wall Frame Cell Gate",
    "shortname": "wall.frame.cell.gate",
    "description": "Marco de pared con reja y puerta."
  },
  {
    "name": "Wall Frame Fence",
    "shortname": "wall.frame.fence",
    "description": "Marco de cerca."
  },
  {
    "name": "Wall Frame Fence Gate",
    "shortname": "wall.frame.fence.gate",
    "description": "Marco de cerca con puerta."
  },
  {
    "name": "Wall Frame Garagedoor",
    "shortname": "wall.frame.garagedoor",
    "description": "Marco de pared con puerta de garaje."
  },
  {
    "name": "Wall Frame Netting",
    "shortname": "wall.frame.netting",
    "description": "Marco de pared con red."
  },
  {
    "name": "Wall Frame Shopfront",
    "shortname": "wall.frame.shopfront",
    "description": "Marco de pared con escaparate comercial."
  },
  {
    "name": "Wall Frame Shopfront Metal",
    "shortname": "wall.frame.shopfront.metal",
    "description": "Marco de escaparate metálico."
  },
  {
    "name": "Wall Window Bars Metal",
    "shortname": "wall.window.bars.metal",
    "description": "Ventana con barrotes metálicos."
  },
  {
    "name": "Wall Window Bars Toptier",
    "shortname": "wall.window.bars.toptier",
    "description": "Ventana con barrotes de alto HP."
  },
  {
    "name": "Wall Window Bars Wood",
    "shortname": "wall.window.bars.wood",
    "description": "Ventana con barrotes de madera."
  },
  {
    "name": "Wall Window Glass Reinforced",
    "shortname": "wall.window.glass.reinforced",
    "description": "Ventana de vidrio reforzado."
  },
  {
    "name": "Wallpaper Tool",
    "shortname": "wallpaper.tool",
    "description": "Herramienta de empapelado. Coloca papel tapiz."
  },
  {
    "name": "Watchtower Wood",
    "shortname": "watchtower.wood",
    "description": "Torre de vigilancia de madera. Puesto defensivo elevado."
  },
  {
    "name": "Water Barrel",
    "shortname": "water.barrel",
    "description": "Barril de agua. Almacenamiento de agua."
  },
  {
    "name": "Water Catcher Large",
    "shortname": "water.catcher.large",
    "description": "Colector de agua grande. Recolecta lluvia."
  },
  {
    "name": "Water Catcher Small",
    "shortname": "water.catcher.small",
    "description": "Colector de agua pequeño."
  },
  {
    "name": "Water Purifier",
    "shortname": "water.purifier",
    "description": "Purificador de agua. Convierte agua sucia en potable."
  },
  {
    "name": "Waterjug",
    "shortname": "waterjug",
    "description": "Jarra de agua. Almacenamiento portátil de agua."
  },
  {
    "name": "Waterpump",
    "shortname": "waterpump",
    "description": "Bomba de agua. Extrae agua del subsuelo (requiere energía)."
  },
  {
    "name": "Weapon Mod Burstmodule",
    "shortname": "weapon.mod.burstmodule",
    "description": "Módulo de ráfaga. Convierte armas a disparo de 3 tiros."
  },
  {
    "name": "Weapon Mod Extendedmags",
    "shortname": "weapon.mod.extendedmags",
    "description": "Cargadores extendidos. Mayor capacidad de munición."
  },
  {
    "name": "Weapon Mod Flashlight",
    "shortname": "weapon.mod.flashlight",
    "description": "Linterna para arma. Ilumina el objetivo."
  },
  {
    "name": "Weapon Mod Gascompressionoverdrive",
    "shortname": "weapon.mod.gascompressionoverdrive",
    "description": "Sobrealimentación por compresión de gas. Mejora tasa de fuego."
  },
  {
    "name": "Weapon Mod Holosight",
    "shortname": "weapon.mod.holosight",
    "description": "Mira holográfica. Aumenta precisión a corta distancia."
  },
  {
    "name": "Weapon Mod Lasersight",
    "shortname": "weapon.mod.lasersight",
    "description": "Láser. Aumenta precisión hip-fire."
  },
  {
    "name": "Weapon Mod Muzzleboost",
    "shortname": "weapon.mod.muzzleboost",
    "description": "Potenciador de boca. Aumenta velocidad de bala."
  },
  {
    "name": "Weapon Mod Muzzlebrake",
    "shortname": "weapon.mod.muzzlebrake",
    "description": "Freno de boca. Reduce retroceso."
  },
  {
    "name": "Weapon Mod Oilfiltersilencer",
    "shortname": "weapon.mod.oilfiltersilencer",
    "description": "Silenciador de filtro de aceite. Reduce ruido."
  },
  {
    "name": "Weapon Mod Silencer",
    "shortname": "weapon.mod.silencer",
    "description": "Silenciador estándar. Reduce ruido y oculta fogatao."
  },
  {
    "name": "Weapon Mod Small Scope",
    "shortname": "weapon.mod.small.scope",
    "description": "Mira pequeña. Zoom ligero."
  },
  {
    "name": "Weapon Mod Sodacansilencer",
    "shortname": "weapon.mod.sodacansilencer",
    "description": "Silenciador de lata de soda. Silenciador improvisado."
  },
  {
    "name": "White Berry",
    "shortname": "white.berry",
    "description": "Baya blanca. Comida cruda y semilla."
  },
  {
    "name": "Wiretool",
    "shortname": "wiretool",
    "description": "Herramienta de cableado. Para construir cableado eléctrico."
  },
  {
    "name": "Wolfmeat Cooked",
    "shortname": "wolfmeat.cooked",
    "description": "Carne de lobo cocida. Comida."
  },
  {
    "name": "Wolfmeat Raw",
    "shortname": "wolfmeat.raw",
    "description": "Carne de lobo cruda."
  },
  {
    "name": "Wood",
    "shortname": "wood",
    "description": "Madera. Recurso básico de construcción."
  },
  {
    "name": "Wood Armor Helmet",
    "shortname": "wood.armor.helmet",
    "description": "Casco de armadura de madera."
  },
  {
    "name": "Wood Armor Jacket",
    "shortname": "wood.armor.jacket",
    "description": "Chaqueta de armadura de madera."
  },
  {
    "name": "Wood Armor Pants",
    "shortname": "wood.armor.pants",
    "description": "Pantalones de armadura de madera."
  },
  {
    "name": "Woodtea",
    "shortname": "woodtea",
    "description": "Té de madera. Aumenta recolección de madera."
  },
  {
    "name": "Woodtea Advanced",
    "shortname": "woodtea.advanced",
    "description": "Té de madera avanzado."
  },
  {
    "name": "Woodtea Pure",
    "shortname": "woodtea.pure",
    "description": "Té de madera puro."
  },
  {
    "name": "Workbench1",
    "shortname": "workbench1",
    "description": "Mesa de trabajo nivel 1. Crafteo básico."
  },
  {
    "name": "Workbench2",
    "shortname": "workbench2",
    "description": "Mesa de trabajo nivel 2. Crafteo intermedio."
  },
  {
    "name": "Workbench3",
    "shortname": "workbench3",
    "description": "Mesa de trabajo nivel 3. Crafteo avanzado."
  }
] as const;
