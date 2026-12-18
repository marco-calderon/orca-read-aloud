import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MODE_INFO, MODES, menuKey, type MenuState } from './modeMenu.ts'

const closed: MenuState = { open: false, active: -1 }
const at = (active: number): MenuState => ({ open: true, active })

test('the modes, labels and hints agree with the mode setting in the manifest', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../../orca-plugin.json', import.meta.url), 'utf8')
  ) as {
    contributes: {
      settings: { key: string; enum?: string[]; enumLabels?: string[]; description?: string }[]
    }
  }
  const setting = manifest.contributes.settings.find((s) => s.key === 'mode')!
  assert.deepEqual([...MODES], setting.enum)
  assert.deepEqual(
    MODES.map((m) => MODE_INFO[m].label),
    setting.enumLabels
  )
  for (const mode of MODES) {
    assert.ok(setting.description!.includes(MODE_INFO[mode].hint), `${mode} hint`)
  }
})

test('a closed menu opens on the selected option with Down, Up, Enter or Space', () => {
  for (const key of ['ArrowDown', 'ArrowUp', 'Enter', ' ']) {
    assert.deepEqual(menuKey(closed, key, 1, 3), { state: at(1), handled: true }, key)
  }
})

test('a closed menu leaves other keys alone', () => {
  assert.deepEqual(menuKey(closed, 'Escape', 1, 3), { state: closed, handled: false })
  assert.deepEqual(menuKey(closed, 'a', 1, 3), { state: closed, handled: false })
})

test('the arrows move the active option and wrap at the ends', () => {
  assert.deepEqual(menuKey(at(0), 'ArrowDown', 0, 3).state, at(1))
  assert.deepEqual(menuKey(at(2), 'ArrowDown', 0, 3).state, at(0))
  assert.deepEqual(menuKey(at(1), 'ArrowUp', 0, 3).state, at(0))
  assert.deepEqual(menuKey(at(0), 'ArrowUp', 0, 3).state, at(2))
})

test('Home and End go to the first and last option', () => {
  assert.deepEqual(menuKey(at(1), 'Home', 0, 3).state, at(0))
  assert.deepEqual(menuKey(at(1), 'End', 0, 3).state, at(2))
})

test('Enter and Space select the active option and close the menu', () => {
  assert.deepEqual(menuKey(at(2), 'Enter', 0, 3), { state: closed, handled: true, select: 2 })
  assert.deepEqual(menuKey(at(1), ' ', 0, 3), { state: closed, handled: true, select: 1 })
})

test('Escape closes the menu and selects nothing', () => {
  assert.deepEqual(menuKey(at(2), 'Escape', 0, 3), { state: closed, handled: true })
})

test('Tab closes the menu and lets the focus move', () => {
  assert.deepEqual(menuKey(at(2), 'Tab', 0, 3), { state: closed, handled: false })
})

test('a letter goes to the next option whose label starts with it', () => {
  const labels = MODES.map((m) => MODE_INFO[m].label)
  assert.deepEqual(menuKey(at(0), 's', 0, 3, labels).state, at(1))
  assert.deepEqual(menuKey(at(1), 'S', 0, 3, labels).state, at(2))
  assert.deepEqual(menuKey(at(2), 's', 0, 3, labels).state, at(1))
  assert.deepEqual(menuKey(at(2), 'x', 0, 3, labels), { state: at(2), handled: true })
})

test('an open menu handles the player keys, so they do not reach the player', () => {
  for (const key of ['f', 'ArrowLeft', 'ArrowRight']) {
    assert.equal(menuKey(at(0), key, 0, 3).handled, true, key)
  }
})
