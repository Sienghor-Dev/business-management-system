/**
 * How a chosen item option reads on its own (cart line, receipt): "Large", "Pearls", but "Sugar 100%"
 * where the option is only a number or a percentage and would mean nothing without its group.
 */
export function optionLabel(groupName: string, optionName: string) {
  return /^[\d.,\s]+%?$/.test(optionName.trim()) ? `${groupName} ${optionName}` : optionName;
}
