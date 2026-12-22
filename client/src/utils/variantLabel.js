// The new-product form starts with "1 piece". Older products may retain that
// placeholder after their unit is changed to a packaged unit.
export function variantLabel(name, unit) {
  return name === '1 piece' && unit && unit !== 'piece' ? `1 ${unit}` : name;
}
