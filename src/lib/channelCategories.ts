export const suggestedCategories = ['Bhajans', 'Stories', 'Education', 'Cartoons', 'Nature', 'Festivals', 'Yoga'];
export const maxCategoryLength = 48;

export function categoryLabel(value: string) {
  const name = value.normalize('NFC').trim().replace(/\s+/g, ' ');
  return ['All', ...suggestedCategories].find((item) => item.toLowerCase() === name.toLowerCase()) ?? name;
}
