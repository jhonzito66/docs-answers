const paths = {
  up: 'M10 16V4M5 9l5-5 5 5',
  down: 'M10 4v12M5 11l5 5 5-5',
  left: 'M16 10H4M9 5l-5 5 5 5',
  right: 'M4 10h12M11 5l5 5-5 5',
  close: 'M5 5l10 10M15 5L5 15',
  documents: 'M4 3.5h8a1 1 0 0 1 1 1V17H5a1 1 0 0 1-1-1zM13 6.5h2.5a.5.5 0 0 1 .5.5v9.5a.5.5 0 0 1-.5.5H13M7 7h3M7 10h3',
  theme: 'M10 3.2a6.8 6.8 0 1 0 0 13.6zM10 3.2a6.8 6.8 0 0 1 0 13.6',
  warning: 'M10 3.2L17.8 16.5H2.2zM10 8.2v3.6M10 14.2v.1',
  plus: 'M10 4v12M4 10h12',
}

export const Icon = ({ name }: { name: keyof typeof paths }) => (
  <svg className="icon" viewBox="0 0 20 20" aria-hidden="true"><path d={paths[name]} /></svg>
)
