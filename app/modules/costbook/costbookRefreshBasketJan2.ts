/**
 * Costbook refresh basket overlay — Billy approved as ranked 2027-01-02.
 * Evidence: Lowe's online prices checked 2027-01-02 (pages crawled 1-4 days
 * prior). Terre Haute store #0215 shelf price/stock NOT verified — Lowe's
 * states local stores do not honor online pricing. These are dated online
 * reference observations for review/promotion, NOT production Costbook
 * writes. Fresh evidence wins over the stale Sep 2026 baseline only after
 * human review; gaps stay gaps; no price is invented.
 */
export interface BasketObservation {
  basketLine: number; category: string; productName: string;
  price: number; unit: string; observedAt: "2027-01-02";
  sourceUrl: string; storeVerified: false;
}
const o = (basketLine:number,category:string,productName:string,price:number,unit:string,sourceUrl:string):BasketObservation =>
  ({basketLine,category,productName,price,unit,observedAt:"2027-01-02",sourceUrl,storeVerified:false});

export const COSTBOOK_REFRESH_BASKET_JAN2: readonly BasketObservation[] = [
  o(1,"Paint & coatings","Valspar Ultra Eggshell Interior Paint + Primer 1 gal",35.98,"$/gal","https://www.lowes.com/pd/Valspar-Ultra-Eggshell-Tintable-Latex-Interior-Paint-Primer-1-Gallon/1000404569"),
  o(1,"Paint & coatings","Valspar SeasonFlex Semi-gloss Exterior Paint + Primer 1 gal",54.98,"$/gal","https://www.lowes.com/pd/Valspar-SeasonFlex-Base-4-Semi-gloss-Exterior-Tintable-Paint-Actual-Net-Contents-116-fl-oz/1000525283"),
  o(1,"Paint & coatings","Valspar Ultra Flat Ceiling Paint 1 gal",29.98,"$/gal","https://www.lowes.com/pd/Valspar-Ultra-Flat-Ceiling-White-Tintable-Interior-Paint-1-Gallon/1002534432"),
  o(1,"Paint & coatings","Zinsser Bulls Eye 1-2-3 Primer 1 gal",30.98,"$/gal","https://www.lowes.com/pd/Rust-Oleum-Bulls-Eye-123-Interior-Exterior-Multi-purpose-Water-based-Wall-and-Ceiling-Primer-1-Gallon/5014446191"),
  o(2,"Drywall & plaster","CertainTeed 1/2-in 4x8 Drywall Panel",13.28,"$/sheet","https://www.lowes.com/pd/CertainTeed-Common-1-2-in-x-4-ft-x-8-ft-Actual-0-5-in-x-4-ft-x-8-ft-Drywall-Panel/1002992798"),
  o(2,"Drywall & plaster","FibaTape Mesh Tape 1.875-in x 300-ft",11.75,"$/roll","https://www.lowes.com/pd/Saint-Gobain-ADFORS-FibaTape-1-875-in-x-300-ft-Mesh-Construction-Self-Adhesive-Joint-Tape/50183369"),
  o(2,"Drywall & plaster","Grip-Rite #6 x 1-5/8 Drywall Screws 5-lb",24.98,"$/box","https://www.lowes.com/pd/Grip-Rite-6-x-1-5-8-in-Bugle-Coarse-Thread-Drywall-Screws-5-lb/3679730"),
  o(3,"Trim, doors & hardware","RELIABILT 3-1/4-in x 8-ft Primed Baseboard",12.48,"$/piece","https://www.lowes.com/pd/EverTrue-3-1-4-in-x-8-ft-Pine-Primed-Finger-Joint-Baseboard-Moulding-Actual-3-25-in-x-8-ft/1000444697"),
  o(3,"Trim, doors & hardware","RELIABILT 2-1/4-in x 7-ft Primed Casing",6.93,"$/piece","https://www.lowes.com/pd/EverTrue-2-1-4-in-x-7-ft-Interior-Wood-Casing-Actual-2-25-in-x-7-ft/1000442731"),
  o(4,"Trim, doors & hardware","RELIABILT Baron Matte Black Entry Knob + Deadbolt Combo",35.98,"$/set","https://www.lowes.com/pd/ReliaBilt-Reliabilt-Baron-Keyed-Entry-Knob-and-Single-Cylinder-Deadbolt-Combo-Pack-in-Matte-Black/1002513592"),
  o(4,"Trim, doors & hardware","RELIABILT Baron Matte Black Bath Privacy Knob",20.98,"$/each","https://www.lowes.com/pd/ReliaBilt-Reliabilt-Baron-Bed-Bath-Knob-in-Matte-Black/1002513478"),
  o(4,"Trim, doors & hardware","National Hardware 4-in Black Gate Hinge",5.98,"$/each","https://www.lowes.com/pd/National-Hardware-8-25-in-Black-Gate-Hinge/50414048"),
  o(5,"Fasteners & adhesives","DAP ALEX Plus Paintable Caulk 10.1 oz",4.48,"$/tube","https://www.lowes.com/pd/DAP-Alex-Plus-10-1-oz-White-Paintable-Latex-Caulk/3053791"),
  o(5,"Fasteners & adhesives","GE Advanced Silicone 2 Bath 10.1 oz",10.98,"$/tube","https://www.lowes.com/pd/GE-Advanced-Silicone-2-Kitchen-and-Bath-Tub-and-Tile-10-1-oz-White-Silicone-Caulk/5013492247"),
  o(5,"Fasteners & adhesives","LIQUID NAILS Construction Adhesive 28 fl oz",6.54,"$/tube","https://www.lowes.com/pd/LIQUID-NAILS-Off-White-Multi-Purpose-Construction-Adhesive-Actual-Net-Contents-28-Fl-Oz/3047191"),
  o(6,"Concrete & masonry","QUIKRETE Re-Cap Concrete Resurfacer 40 lb",36.98,"$/bag","https://www.lowes.com/pd/QUIKRETE-ReCap-Concrete-Resurfacer/1000812310"),
  o(6,"Concrete & masonry","QUIKRETE 80-lb Concrete Mix",6.24,"$/bag","https://www.lowes.com/pd/QUIKRETE-80-lb-High-Strength-Concrete-Mix/3006075"),
  o(7,"Tile & flooring","Style Selections Futuro 12x24 Porcelain Tile",1.88,"$/sqft","https://www.lowes.com/pd/Style-Selections-Futuro-White-12-in-x-24-in-Glazed-Porcelain-Marble-Look-Tile/50449562"),
  o(7,"Tile & flooring","MAPEI UltraFlex 1 Thinset 50 lb",13.98,"$/bag","https://www.lowes.com/pd/MAPEI-UltraFlex-1-50-lb-White-Thinset-Tile-Mortar/5014029391"),
  o(7,"Tile & flooring","MAPEI Ultracolor Plus FA Grout 10 lb",20.98,"$/bag","https://www.lowes.com/pd/MAPEI-Ultracolor-Plus-FA-10-lb-Timberwolf-All-in-One-Sanded-Grout/5013983363"),
  o(8,"Plumbing","Moen Edison Kitchen Faucet 87042SRS",161.59,"$/each","https://www.lowes.com/pd/Moen-Edison-Spot-Resist-Stainless-1-Handle-Deck-Mount-High-Arc-Handle-Lever-Commercial-Residential-Kitchen-Faucet/999930554"),
  o(8,"Plumbing","SharkBite Quarter-Turn Angle Stop Valve",13.98,"$/each","https://www.lowes.com/pd/SharkBite-Brass-1-2-in-Compression-x-7-16-in-1-2-in-OD-Slip-joint-Quarter-Turn-Angle-Valve/1001851986"),
  o(8,"Plumbing","Aero Pure Bathroom Exhaust Fan 140 CFM",150.09,"$/each","https://www.lowes.com/pd/Aero-Pure-Slim-Fit-Adjustable-Speed-80-140-CFM-Bathroom-Exhaust-Fan-Ceiling-Wall-Mount-Energy-STAR-White/5001795013"),
  o(9,"Electrical & lighting","Eaton 15A GFCI Outlet TRGF15W",19.98,"$/each","https://www.lowes.com/pd/Eaton-15-Amp-125-Volt-Tamper-Resistant-GFCI-Residential-Decorator-Outlet-White/5014437359"),
  o(9,"Electrical & lighting","Westinghouse LED Outdoor Wall Fixture",59.99,"$/each","https://www.lowes.com/pd/Westinghouse-Lighting-Traditional-One-Light-6-Watt-LED-Outdoor-Exterior-Wall-Fixture/9019919"),
  o(10,"Exterior: siding/roofing/fence/deck","ProWood Dog Ear Fence Picket 12-pack",40.72,"$/pack","https://www.lowes.com/pd/ProWood-1-2-in-x-4-in-x-6-ft-Pressure-Treated-Pine-Dog-ear-Fence-Picket/5017296365"),
  o(11,"Lumber & sheet goods","Severe Weather 2x4x8 Pressure Treated Lumber",7.17,"$/board","https://www.lowes.com/pd/Severe-Weather-2-in-x-4-in-x-8-ft-2-Btr-Hem-fir-Above-ground-Pressure-Treated-Lumber/5016087963"),
  o(12,"Fasteners & adhesives","Deck Plus #10 x 3-in Deck Screws 62-ct",11.98,"$/box","https://www.lowes.com/pd/Deck-Plus-10-x-3-in-Ceramic-Deck-Screws-1-lb/1000765908"),
  o(12,"Fasteners & adhesives","Metabo HPT 18ga Brad Nails 5000-ct",20.98,"$/box","https://www.lowes.com/pd/Hitachi-1-1-4-Inch-18-Gauge-Brad-Finish-Nail-Metabo-HPT-14106SHPT/5001852141"),
  o(13,"Trim, doors & hardware","DEXSO Garage Door Weather Seal Kit 33 ft",26.73,"$/kit","https://www.lowes.com/pd/DEXSO-33Ft-x-2In-EPDM-Rubber-Garage-Door-Weather-Seal-L-Bend-Top-and-Side-Blocker-Porcelain-Overhead-Door-Seal-Kit/106642398"),
  o(14,"Exterior: siding/roofing/fence/deck","LP SmartSide Panel Siding 4x8",47.98,"$/panel","https://www.lowes.com/pl/siding-stone-veneer/4294934233-982555939"),
  o(14,"Insulation & HVAC","Owens Corning R-13 Batt 106.56 sq ft",47.47,"$/pack","https://www.lowes.com/pd/Owens-Corning-R-13-Wall-106-56-sq-ft-Unfaced-Fiberglass-Batt-Insulation-Individual-Pack/1000515549"),
  o(15,"Exterior: siding/roofing/fence/deck","GAF Timberline HDZ Shingles 33.33 sq ft/bundle",55.97,"$/bundle","https://www.lowes.com/pd/GAF-Timberline-HDZ-Sierra-Sand-Algae-Resistant-Architectural-Roof-Shingles-33-33-sq-ft-per-Bundle/5018103993"),
];

/** Gaps: no verified price — stay stale-labelled, never $0. */
export const COSTBOOK_REFRESH_BASKET_JAN2_GAPS: readonly string[] = [
  "Easy Sand 45: Lowe's page returned no price 2027-01-02",
  "Plus 3 4.5-gal: $14.40 returned but suspect vs $22-25 elsewhere — excluded pending store verify",
  "PVA primer: $14.98 vs $24.98 bundle conflict — excluded pending store verify",
  "Line 16 sign-job materials: no live check returned — gap",
  "Terre Haute #0215 shelf price/stock for all lines: unverified (online reference only)",
];
