export const meals = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];

export function validateServing(value) {
  const text = String(value).trim();
  const amount = Number(text);
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) || amount <= 0) {
    return 'Enter a serving amount greater than zero, such as 1 or 1.5.';
  }
  const fraction = text.split('.')[1]?.replace(/0+$/, '') ?? '';
  if (amount >= 100000000 || fraction.length > 4) {
    return 'Enter a smaller serving amount below 100,000,000 with at most four decimal places.';
  }
}

export function validateMeal(value) {
  return meals.includes(value) ? undefined : 'Choose Breakfast, Lunch, Dinner, or Snack.';
}
