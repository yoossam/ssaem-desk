// 쌤데스크의 자리: 설정·렌더러 폴더(~/.ssaem-desk)와 작업함 안의 기억 폴더(.쌤데스크).
// 예전 이름으로 쓰던 자리(~/.cheokcheok, 옛 기억 폴더)가 있고 새 자리가 없으면 그대로 이어 쓴다(옮기지 않음).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const NAME = 'ssaem-desk', OLD_NAME = 'cheokcheok-ssaem';
const pickDir = (n, o) => (!fs.existsSync(n) && fs.existsSync(o) ? o : n);
const HOME_DIR = pickDir(path.join(os.homedir(), '.ssaem-desk'), path.join(os.homedir(), '.cheokcheok'));
const CONF = path.join(HOME_DIR, 'config.json');
const STATE = '.쌤데스크', OLD_STATE = '.\uCC99\uCC99\uC324';   // 옛 기억 폴더 이름(그대로 이어 읽기)
const stateDir = desk => pickDir(path.join(desk, STATE), path.join(desk, OLD_STATE));

module.exports = { NAME, OLD_NAME, HOME_DIR, CONF, STATE, stateDir };
