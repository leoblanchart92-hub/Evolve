'use strict';

const { execFile } = require('node:child_process');

const WINDOWS_SETTINGS = Object.freeze({
  wifi: 'ms-settings:network-wifi',
  bluetooth: 'ms-settings:bluetooth',
  airplane: 'ms-settings:network-airplanemode',
  energySaver: 'ms-settings:batterysaver',
  nightLight: 'ms-settings:nightlight',
  doNotDisturb: 'ms-settings:notifications',
}



module.exports = { readBattery, WINDOWS_SETTINGS };
