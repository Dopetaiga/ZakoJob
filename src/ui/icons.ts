export type IconName =
  | 'board'
  | 'calendar'
  | 'mail'
  | 'timeline'
  | 'plus'
  | 'star'
  | 'chevron-down'
  | 'chevron-up'
  | 'chevron-left'
  | 'chevron-right'
  | 'check'
  | 'circle-plus'
  | 'circle-x'
  | 'minus'
  | 'rotate-ccw'
  | 'x'
  | 'link'
  | 'external-link'
  | 'arrow-up-right'
  | 'pencil'
  | 'settings-2'
  | 'file-text';

const SVG_NS = 'http://www.w3.org/2000/svg';

const ICON_PATHS: Record<IconName, string[]> = {
  mail: ['M5 5h14q3 0 3 3v8q0 3-3 3H5q-3 0-3-3V8q0-3 3-3Z', 'm3 7 8 6q1 .75 2 0l8-6'],
  board: [
    'M5 7h14a2.5 2.5 0 0 1 2.5 2.5v9A2.5 2.5 0 0 1 19 21H5a2.5 2.5 0 0 1-2.5-2.5v-9A2.5 2.5 0 0 1 5 7Z',
    'M8.5 7V5a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v2M2.5 12q9.5 4.5 19 0M12 14v2',
  ],
  calendar: [
    'M6 5h12q3 0 3 3v10q0 3-3 3H6q-3 0-3-3V8q0-3 3-3ZM8 3v4m8-4v4M3 10h18M8 14h2m4 0h2M8 17h2',
  ],
  timeline: ['M4 3v18M8 5h7M12 12h8M8 19h5'],
  plus: ['M5 12h14', 'M12 5v14'],
  star: [
    'M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z',
  ],
  'chevron-down': ['m6 9 6 6 6-6'],
  'chevron-up': ['m18 15-6-6-6 6'],
  'chevron-left': ['m15 18-6-6 6-6'],
  'chevron-right': ['m9 18 6-6-6-6'],
  check: ['M20 6 9 17l-5-5'],
  'circle-plus': ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M8 12h8', 'M12 8v8'],
  'circle-x': [
    'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z',
    'm15 9-6 6',
    'm9 9 6 6',
  ],
  minus: ['M5 12h14'],
  'rotate-ccw': [
    'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8',
    'M3 3v5h5',
  ],
  x: ['M18 6 6 18', 'm6 6 12 12'],
  link: [
    'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71',
    'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71',
  ],
  'external-link': [
    'M15 3h6v6',
    'M10 14 21 3',
    'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
  ],
  'arrow-up-right': ['M7 7h10v10', 'M7 17 17 7'],
  pencil: [
    'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z',
  ],
  'settings-2': [
    'M14 17H5',
    'M19 7h-9',
    'M17 20a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
    'M7 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  ],
  'file-text': [
    'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z',
    'M14 2v4a2 2 0 0 0 2 2h4',
    'M10 9H8',
    'M16 13H8',
    'M16 17H8',
  ],
};

export function createIcon(name: IconName, className = 'zj-icon'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  if (className) {
    svg.setAttribute('class', className);
  }
  for (const d of ICON_PATHS[name]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}
