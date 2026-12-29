// 适配器注册表：新增异构站点时在此注册（方正系报纸无需改这里，只改 papers.json）

import * as founder from './founder.js';
import * as amuc from './amuc.js';
import * as stdaily from './stdaily.js';
import * as xfrb from './xfrb.js';
import * as bjnews from './bjnews.js';
import * as cnpharm from './cnpharm.js';

export const adapters = { founder, amuc, stdaily, xfrb, bjnews, cnpharm };
