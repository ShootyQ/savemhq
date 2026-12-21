// Curated US new-vehicle makes, including light trucks. Cross-checked against
// https://www.epa.gov/compliance-and-fuel-economy-data/data-cars-used-testing-fuel-economy
// Keep IDs stable for saved finds and any future make-to-model links.
// "Rare" is a game bonus, not a sales ranking.
export const brands = [
  ["acura", "Acura"],
  ["alfa-romeo", "Alfa Romeo", "alfa", true],
  ["aston-martin", "Aston Martin", "", true],
  ["audi", "Audi"],
  ["bentley", "Bentley", "", true],
  ["bmw", "BMW"],
  ["buick", "Buick"],
  ["cadillac", "Cadillac", "caddy"],
  ["chevrolet", "Chevrolet", "chevy"],
  ["chrysler", "Chrysler"],
  ["dodge", "Dodge"],
  ["ferrari", "Ferrari", "", true],
  ["fiat", "FIAT"],
  ["ford", "Ford"],
  ["genesis", "Genesis"],
  ["gmc", "GMC"],
  ["honda", "Honda"],
  ["hyundai", "Hyundai"],
  ["ineos", "INEOS", "", true],
  ["infiniti", "INFINITI"],
  ["jeep", "Jeep"],
  ["kia", "Kia"],
  ["lamborghini", "Lamborghini", "lambo", true],
  ["land-rover", "Land Rover", "range rover"],
  ["lexus", "Lexus"],
  ["lincoln", "Lincoln"],
  ["lotus", "Lotus", "", true],
  ["lucid", "Lucid", "", true],
  ["maserati", "Maserati", "", true],
  ["mazda", "Mazda"],
  ["mclaren", "McLaren", "", true],
  ["mercedes-benz", "Mercedes-Benz", "benz merc mb"],
  ["mini", "MINI"],
  ["mitsubishi", "Mitsubishi"],
  ["nissan", "Nissan"],
  ["polestar", "Polestar", "", true],
  ["porsche", "Porsche"],
  ["ram", "Ram"],
  ["rivian", "Rivian"],
  ["rolls-royce", "Rolls-Royce", "rolls", true],
  ["subaru", "Subaru"],
  ["tesla", "Tesla"],
  ["toyota", "Toyota"],
  ["vinfast", "VinFast", "", true],
  ["volkswagen", "Volkswagen", "vw"],
  ["volvo", "Volvo"],
].map(([id, name, aliases = "", rare = false]) => ({ id, name, aliases, rare }));

export function matchingBrands(query) {
  const normalize = (value) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
  const key = normalize(query);
  return brands.filter(
    ({ name, aliases }) => normalize(name).includes(key) || normalize(aliases).includes(key),
  );
}
