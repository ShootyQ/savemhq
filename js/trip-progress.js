export const milestones = [
  [5, "Rolling out"],
  [10, "Highway hunter"],
  [26, "Halfway there"],
  [35, "Road warrior"],
  [45, "Almost America"],
  [51, "All 51"],
];

export function awards(states) {
  return [
    ...milestones.map(([n, title]) => ({ title, label: n, earned: states.length >= n })),
    { title: "Island spotter", label: "HI", earned: states.includes("Hawaii") },
    { title: "Northern explorer", label: "AK", earned: states.includes("Alaska") },
  ];
}
