// Word parts used to recognise solid compounds: "buttermilk" for "milk",
// "headlamp" for "lamp", "cheesecake" for "cheese".
// Written by hand. Short lists on purpose: a part that is not listed is not matched,
// so "carbon", "nutrition", "price" and "comfortable" never become car, nut, rice or table.
// Keep this file identical in every tool that uses it (npm test checks it).

// Parts that may stand in FRONT of the keyword.
export const FIRST = `
almond apple banana barley bean beef black blue bread breast brown butter cake caramel cashew cheese chest chick
chocolate cocoa coco coffee corn cow crab cran cray cream crisp cotton elder egg finger flat flax fish fruit garlic ginger
goat goose grape green ground hazel hemp honey hot huckle ice jelly king lingon lobster logan maple meat milk mint
mul mush oat oil onion oyster pan pea peanut pecan pepper pine pistachio pop poppy potato poke quinoa rasp red rice rye
salmon sea sesame sheep shell short sour soy soya spice star straw sugar sun sweet sword tea tomato vanilla
veggie wal walnut water wheat white whole yellow yogurt boysen bil dew cat cod craw gold monk mince lin rape
aero air arm baby back band base basket bath bed bicycle bird boat book bottle box cable camp candle chain child
clip coat cook cooking cross cup deck desk dish dirt dog door drawer dust fire flash floor folding foot garden gas gate
grill hack hair half hand head heat heavy high home horse house infant jack jig kick kids ladder lamp lap laser
lawn light love lounge micro mini motor mountain mouth multi night over patio pen pet play pocket pool post power pre
push race rail ride roller rope sand sauce scooter screw seat shoulder side sink ski sleep snow soft sport spot
stair steam step stock stool stop stove street stroller super swim swing table tail tooth tow toy trail travel
tread trench truck tub turbo wall wash wheel wind window wood work wrist
body dodge foos gum hover key long note paddle paint pin racquet surf volley wake whirl
ear eye fiber smart spark sweat
`.trim().split(/\s+/);

// Parts that may stand BEHIND the keyword.
export const SECOND = `
bread breads brittle burger burgers butter butters cake cakes crumb crumbs dip dips dog dogs fat flake flakes flour meal nog powder roll rolls
sauce shake shakes shell shells spread spreads starch steak steaks stick sticks syrup
bag bags board boards bottle bottles box boxes brush brushes cable cables case cases chair chairs charger chargers
cover covers holder holders lamp lamps light lights lock locks mat mats pack packs pad pads rack racks rail rails
seat seats set sets stand stands strap straps top tops
`.trim().split(/\s+/);

// Real compounds that are a different thing from the keyword: "keyword:compound".
export const NOT_THE_SAME = new Set([
  'nut:butternut', 'nut:doughnut', 'butter:butternut', 'wheat:buckwheat', 'pan:pancake',
  'cup:cupcake', 'cup:cupboard', 'dog:hotdog', 'ham:hamburger', 'egg:eggshell', 'bean:beanbag',
  'pea:peacoat', 'bean:beanstalk', 'dresser:hairdresser', 'oil:oilseed', 'corn:cornerstone',
  'ring:starring', 'ring:tearing', 'ring:searing', 'car:carroll', 'car:carrack', 'car:carcase', 'bar:barrack', 'pie:poppie',
  'set:sunset', 'milk:milkweed', 'ham:popham', 'rack:tamarack', 'dish:reddish',
]);
