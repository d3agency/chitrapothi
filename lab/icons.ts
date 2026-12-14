const paths = {
  pointer: 'M4 3l16 8-7 2-3 7z',
  play: 'M6 4l13 8-13 8z',
  reset: 'M3 5v6h6M3 11a9 9 0 1 1 2 7',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  layers: 'M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5',
  minus: 'M5 12h14',
  plus: 'M5 12h14M12 5v14',
  fit: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  sliders: 'M3 7h10m4 0h4M3 17h4m4 0h10M13 5h4v4h-4zM7 15h4v4H7z',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 1 0 0 18m0-9v4m0-8v.1',
  frame: 'M7 3v18M17 3v18M3 7h18M3 17h18',
  text: 'M5 8V5h14v3M12 5v14m-3 0h6',
  image: 'M4 4h16v16H4zM4 17l5-6 3 4 3-3 5 6M15 8h.1',
  box: 'M4 4h16v16H4z',
  column: 'M5 4h14v6H5zM5 14h14v6H5z',
  row: 'M4 5h6v14H4zM14 5h6v14h-6z',
  arrow: 'm9 5 7 7-7 7',
}

export function icon(name: keyof typeof paths) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`
}

for (const el of document.querySelectorAll('i[data-icon]')) {
  const name = el.getAttribute('data-icon')
  if (name && isIcon(name)) el.innerHTML = icon(name)
}

function isIcon(key: string): key is keyof typeof paths {
  return Object.hasOwn(paths, key)
}
