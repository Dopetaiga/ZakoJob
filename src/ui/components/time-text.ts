/** formatTimeValue 的首行是日期与时刻，换行后是供核对的来源注释。 */
export function setTimeText(element: HTMLElement, text: string): void {
  const newline = text.indexOf('\n');
  if (newline < 0) {
    element.textContent = text;
    return;
  }
  element.textContent = text.slice(0, newline + 1);
  const note = document.createElement('small');
  note.className = 'zj-time-note';
  note.textContent = text.slice(newline + 1);
  element.append(note);
}
