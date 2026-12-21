'use strict';
var obsidian = require('obsidian');
var child_process = require('child_process');
var path = require('path');
class NodePlugin extends obsidian.Plugin {
    onload() {
        window.__obNode = child_process.execSync('echo merhaba').toString();
    }
}
module.exports = NodePlugin;
