'use strict'
// Настройки GreenTube: маленький JSON-файл в папке данных приложения.

const { app } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const DEFAULTS = {
  adblock: true,
  sponsorBlock: true,
  // Категории SponsorBlock: https://wiki.sponsor.ajay.app/w/Segment_Categories
  sponsorBlockCategories: ['sponsor', 'selfpromo', 'interaction'],
  dislikes: true,
  downloadButton: true,
  // VP9/AV1 декодируются программно на старых Mac — H.264 идёт аппаратно.
  preferH264: false,
  windowBounds: null,
}

let cache = null

function file() {
  return path.join(app.getPath('userData'), 'settings.json')
}

function load() {
  if (cache === null) {
    try {
      cache = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file(), 'utf8')) }
    } catch {
      cache = { ...DEFAULTS }
    }
  }
  return cache
}

function get(key) {
  return load()[key]
}

function set(key, value) {
  load()[key] = value
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true })
    fs.writeFileSync(file(), JSON.stringify(cache, null, 2))
  } catch (error) {
    console.error('[GreenTube] не удалось сохранить настройки', error)
  }
}

module.exports = { get, set, load }
