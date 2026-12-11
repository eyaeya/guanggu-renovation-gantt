# 光谷润府施工计划

浏览器查看器使用 Bryntum Gantt Community，部署在 GitHub Pages。[打开施工计划](https://eyaeya.github.io/guanggu-renovation-gantt/)

## 在网页上试排

点击左侧可调整的日期或投入，输入新值后按 Enter。修改开始日期会移动任务并保留工期，修改完成日期会保留开始日期。也可拖动右侧甘特条任一端，另一端保持原位置。点击「恢复原计划」可清除当前标签页的试排。

## 更新线上计划

在 Mac 的 OmniPlan 里选中「光谷润府施工计划」窗口，在本仓库执行：

```sh
npm run publish:plan
```

命令从打开文档读取实际情景，校验任务、依赖和排期，生成加密快照。有变更时只提交快照并推送 `main`，随后等待 Pages 生效并解密回读线上版本。终端同时输出主要日期变更。命令执行失败后可以重试。

依赖 Node.js 22 或以上、Python 3、已授权访问 OmniPlan 的本机终端，以及有仓库推送权限的 Git。默认计划路径是本机 `Documents/其他资料/光谷润府/装修/光谷润府施工计划.oplx`。迁移文件时通过 `GUANGGU_OMNIPLAN_PATH` 指定新路径。发布密码保存在本机钥匙串的 `cn.guanggu-renovation-gantt.pages-password` 项里，线上页面和仓库只持有加密快照。

## 本地核验

```sh
npm ci
npm test
node scripts/publish-plan.mjs --audit
npm run dev
```

`npm run snapshot` 生成本地加密快照，调试时可先用此命令。若只需核对线上版本，执行 `node scripts/publish-plan.mjs --verify-online`。
