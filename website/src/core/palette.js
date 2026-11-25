/** Canvas / SVG 调色板 —— 移植自 config.PALETTES，深色走独立配色 */
export const PALETTES = {
  light: {
    accent: '#22996a',
    accent2: '#35b781',
    grid: '#ECEEF1',
    label: '#98a0ae',
    ringTrack: '#ECEEF1',
    heatEmpty: '#EBEDF0',
    heatFuture: 'rgba(235,237,240,0.35)',
    heatLevels: ['#EBEDF0', '#C6E7D5', '#7FD3AB', '#3FA97C', '#1F7A57']
  },
  dark: {
    accent: '#3ec38d',
    accent2: '#5ad9a6',
    grid: '#3a4048',
    label: '#8b93a1',
    ringTrack: '#3a4048',
    heatEmpty: '#2c3038',
    heatFuture: 'rgba(44,48,56,0.35)',
    heatLevels: ['#2c3038', '#1d4a38', '#2a8a60', '#3ec38d', '#7fe0b5']
  }
}

export function isDark() {
  return document.documentElement.getAttribute('data-theme') === 'dark'
}
