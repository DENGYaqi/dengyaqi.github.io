# 项目展示

公开网站由 GitHub Pages 托管；本目录是独立的 Cloudflare Worker。项目正文和访客账号保存在 D1，图片保存在私有 R2 桶。未登录游客可直接浏览工作经历、教育经历、其他项目及已整理的项目详情，导航仅显示这三项与“返回主页”。登录管理员保留账号管理、申请审核、演示授权、退出登录和原有启动功能；普通登录访客的已有权限不变。项目内容仍从 D1/R2 读取，不进入公开仓库。

游客媒体仅开放当前四语 `showcase` 的封面/图标，以及非保密 `detail` 使用的截图和列表 slides；必须是同项目的 PNG/JPEG/WebP。旧上传、GIF、学术 PDF、草稿和保密详情保持访问限制。五个保密项目继续显示禁用的“保密项目”按钮，仅开放已选卡片封面/图标。匿名页面不输出本地或远程启动控件；启动接口仍执行原登录、角色、授权与 CSRF 校验。

## 本地预览

需要 Node.js 24+ 和 Ruby。Windows 用户名含非 ASCII 字符时，Ruby 可能无法读取路径；可先将仓库映射为只含英文的盘符，再从映射盘符运行以下命令。

```sh
npm ci
npx wrangler d1 migrations apply yaqi-projects --local
node scripts/bootstrap-admin.mjs admin@example.com --local
npm run check
npm run dev
```

首次管理员密码只在创建成功后显示一次。`npm run dev` 默认在 `http://127.0.0.1:8787/zh/experiences/` 提供游客预览，管理员仍使用 `/zh/login/` 登录。本地 D1 和正式 D1 相互独立。

## 正式切换顺序

1. 在 Cloudflare 控制台确认现有 D1 `yaqi-projects` 和私有 R2 `yaqi-projects-media` 的绑定仍与 `wrangler.jsonc` 一致。R2 不启用公共 `r2.dev` 地址或公共自定义域名。
2. 登录 Wrangler，运行 `npx wrangler d1 migrations apply yaqi-projects --remote`。已有项目数据会保留，新迁移增加账号、会话、登录限速和申请记录表。
3. 运行 `node scripts/bootstrap-admin.mjs <管理员邮箱> --remote` 建立首个管理员。保存屏幕上只显示一次的密码，不要提交到仓库。
4. 运行 `npm run deploy`。此时先**保留 Worker 的 Cloudflare Access 整站保护**。登录 Access 后，检查 `/{lang}/login/`、申请页、未登录会话的公开列表、详情、选定图片及管理入口限制、管理员申请列表与账号管理、访客账号登录、退出后返回公开网站，以及四种语言。登录页和本站会话工作正常后才关闭该 Worker 的 Access 整站保护。
5. 关闭 Access 后，用无痕窗口检查正式地址：已发布的三类列表、已整理的非保密详情和选定静态图片应无需登录；后台、启动操作、配置说明、旧附件与未选图片仍受原权限校验。管理员登录后应保留管理导航和操作。若超出公开范围，回滚 Worker 并恢复展示数据备份后排查。

密码哈希连续执行六段各 100,000 次的 PBKDF2，以适配 Workers 单次最多 100,000 次的限制，并维持总计 600,000 次计算。已在部署后的 Worker 上验证真实登录；若以后 CPU 用量超出套餐限制，应升级套餐，不能降低密码校验强度。

## 访客账号与内容

访客可在 `/{lang}/request-access/` 填写邮箱及申请理由。申请只进入 D1 待审核列表，不会自动开通账号或发信。管理员登录后在 `/{lang}/admin/requests/` 批准或拒绝申请；批准新访客会创建账号，批准已有访客会重置密码并撤销旧会话。系统生成的密码只在提交后的页面显示一次，由管理员自行发给对应邮箱。管理员也可在 `/{lang}/admin/accounts/` 创建、重置或停用账号。每位访客使用独立账号；停用或重置密码会撤销该账号已有会话。访客无注册或后台入口。本站会话最长 24 小时，退出时立即撤销。

项目与教育经历不提供网页编辑后台。将包含学校、项目草稿或已发布项目的私有 JSON 保存在公开仓库之外，运行 `node scripts/import-private-content.mjs <私有文件路径> --local|--remote` 导入。已发布项目须有四语标题、摘要和正文；同时未关联工作与学校的已发布项目显示在“其他项目”，无需新增数据库字段。学校 `key` 用于长期有效的定位链接。工作经历页面的私有内容也通过同一命令导入：`work_experiences` 数组按公开经历的 `key` 对应，每项含四语 `description` 和按显示顺序排列的 `projects`；每个项目有四语 `title`，已有详情时可填 `project_id`。教育时间线由 `education_experiences` 数组导入，每项按学校 `key` 对应，`details` 在四语下分别含 `degree`、`study_mode`、`major`，`projects` 按展示顺序列四语 `title` 和可选 `project_id`；无项目时填空数组。只有该 ID 对应的项目已发布且关联同一经历或学校，标题才会变成详情链接，否则只显示“待完善”。“其他项目”保留站内介绍；在线体验按下述运行器流程单独授权，不直接公开本机入口；不要将本机或局域网 IP 写入线上页面。项目图片与学术 PDF 保存在不开放公共域名的私有 R2 桶，并分别由 D1 的 `media`、`project_files` 表记录关联。项目正文、学术 PDF 和原始资料不得提交到公开 Git 仓库；导入文件前要检查其中的第三方联系方式。公开博客的教育卡片与登录后 D1 内容分别维护。

项目详情可按模块展示 GIF。每种语言的 `translations.modules` 使用同顺序的 `[{"title":"模块名称","media_id":"GIF UUID","poster_id":"封面 UUID","caption":"操作步骤及演示边界"}]`；四语使用相同的 GIF 和封面 ID。`poster_id`、`caption` 可选，旧模块仍兼容。带封面的模块默认只加载静态图，点击播放后加载 GIF；停止、关闭放大视图或切到后台时恢复封面。一次只播放一段，放大视图支持适应窗口、原尺寸和 Escape 关闭。项目从工作或学校页面打开时，详情顶部和底部保留对应来源的返回链接。

同一私有清单添加 `media: [{"id":"媒体 UUID","project_id":"项目 UUID","file":"绝对路径","sort_order":0}]`。GIF 和封面使用独立的新 ID，封面支持 PNG、JPEG、WebP。GIF 限 24 MiB、2–600 帧，封面限 4 MiB、单帧；尺寸不超过 2560×1600。脚本检查实际格式并完整解码，拒绝截断文件、重复 ID、跨项目引用和四语模块不一致。

采集前核对源码版本、真实入口、完整操作和结果，使用演示数据；不要录入客户信息、凭据或桌面通知。保留应用导航和结果区，长流程分段。缺少企业接口、设备或授权时，在四语介绍中说明已验证范围和具体阻碍；模拟数据、离线兜底及历史安装包必须标明。原录屏、私有清单、备份和项目正文均留在公开仓库外。

工作、教育和其他项目列表共用项目卡片。四语 `translations[lang].showcase` 可填写 `type`、`platform`、`date`、`role`、`tags`、`stack`、`description` 和 `link_label`；`metadata_icons: true` 显示信息图标，`summary: ""` 隐藏列表摘要。场景封面使用同项目的 `cover_media_id`，配合 `cover_fit: "cover"` 铺满图片区及 `cover_only: true` 限制为列表封面；该图片不会加入详情截图，原有 `modules`、`slides`、正文、PDF 和启动入口保持独立。

替换顺序：

1. 导出旧项目、关联与媒体记录，下载旧对象并记录 SHA-256。在清单的 `preserve_project_ids` 中列出本次不处理的项目 ID。
2. 准备四语内容、GIF、封面。运行 `node scripts/upload-private-gifs.mjs <私有清单>` 仅校验。需要撤下的旧展示资源填入 `retire_media`，每项含 `id`、`project_id`、`object_key`、`backup_file`、`sha256`；只能指定同一清单中重整项目的旧媒体。
3. 加 `--local` 进行本地演练。脚本先上传全部新对象，下载校验与本地文件一致后，才导入内容和媒体记录，并移除指定的旧媒体记录。旧 R2 对象此时仍保留。不能先导入带新媒体引用的内容。
4. 本地验收后使用 `--remote`，检查四语项目链接、静态封面、播放/停止、放大、移动端、未登录访问和保留项目。重复使用已有媒体 ID 会拒绝，避免静默覆盖；失败时先核对 D1 当前状态，保留旧对象及备份，不直接重新生成清理清单。
5. 页面验收完成后，运行 `node scripts/retire-private-media.mjs <私有清单> --local|--remote`。它再次检查当前数据库没有旧媒体记录或引用，且远程对象与备份一致。确认输出范围后加 `--delete-verified`，仅删除清单中的精确对象，不遍历或清空桶。

D1 与 R2 不能跨服务原子更新。上传或导入失败时不要清理旧对象；若导入失败，应从备份和当前数据库确定是否需要恢复内容。恢复已清理的媒体时，先将备份按原 `object_key` 上传，再恢复相应媒体记录及旧内容。任何恢复操作都必须排除无关项目，且先备份当前状态。`project_files` 中的学术资料不属于 GIF 清理范围。

项目术语词典由 D1 的 `glossary_terms` 和 `project_glossary_terms` 维护。先应用迁移，再将仓库外的私有 JSON 传给 `node scripts/import-private-glossary.mjs <私有文件路径> --local|--remote`。文件包含 `terms` 数组（每项有稳定 `key` 和 `translations`，其中 `zh`、`en`、`ja`、`fr` 各含非空 `text` 与 `definition`）及 `projects` 数组（每项有项目 `id` 和术语 `key` 的 `terms` 数组）。每个项目详情只请求一次受保护的 `/{lang}/projects/{id}/glossary/`；响应不缓存。同一词条可关联多个项目，词条和解释只存一份。导入时只更新文件列出的项目关联；需要清空某项目词条时，为该项目提供空 `terms` 数组。术语正文不进入公开仓库。

## 路径

管理员还可使用独立的“启动本机项目”模式：通过短期签名凭证唤起当前电脑的启动器，启动登记过的 Docker 容器并打开本地页面。安装、配置与测试见 [本机项目启动](local-launcher/README.md)。此模式由 `LOCAL_LAUNCH_ENABLED` 控制，不会开启访客的远程体验，也不向网页提供本机地址。普通访客继续使用下述远程体验权限规则。

新增“项目启动与演示”区域位于每段 GIF 下方。功能默认关闭，未配置项目只显示未开放提示；开启后只有获得项目授权的已登录访客能启动。授权管理、运行器配置、域名接入、隔离要求和验收步骤见 [本地演示启动器](demo-runner/README.md)。本机地址和密钥不进入项目页面或公开仓库。

- `GET /api/projects/{id}/runtime`：读取当前访客的可用状态。
- `POST /api/projects/{id}/launch`：经 CSRF 与项目授权校验后创建或复用任务。
- `/{lang}/launch/{id}/`：等待、进入、结束体验。
- `GET /api/launches/{id}`、`POST /api/launches/{id}/open|stop`：仅任务所属登录会话可用。
- `POST /api/runner/poll`、`POST /api/runner/jobs/{id}/result`：仅持有启动器凭据及对应任务凭据的本地服务可用。
- `/{lang}/admin/runtime-grants/`：管理员按项目授予或撤销访客体验权限。

- `/{lang}/login/`：独立登录页；登录成功后仅返回本站内已验证的目标路径。
- `/{lang}/request-access/`：申请查看，保存邮箱、理由和原目标位置；申请本身不授权访问。
- `/{lang}/projects/`：其他项目列表；`/{lang}/projects/{id}/`：已发布且已整理为 `detail` 的非保密项目详情无需登录；旧正文保留登录限制；`/{lang}/projects/education/`：完整教育时间线；`/{lang}/projects/education/{key}/`：单所学校及对应项目。
- `/{lang}/projects/{id}/glossary/`：登录后一次读取该项目当前语言的术语；草稿仅管理员可读。
- `/{lang}/experiences/`：完整工作经历时间线；`/{lang}/experiences/{key}/` 与 `/{lang}/projects/work/{key}/`：单段经历及对应的项目名单。
- `/files/{id}`：仅登录后下载已发布项目的学术 PDF；草稿文件仅管理员可读。
- `/{lang}/admin/accounts/`：访客账号管理；`/{lang}/admin/requests/`：申请审核。原内容管理地址已关闭。
- `/{lang}/logout/`：撤销当前会话并返回公开网站同语言的“关于我”。

`lang` 为 `zh`、`en`、`ja` 或 `fr`。所有 HTML 和图片响应均禁用缓存和搜索索引。四语内容齐备后，项目才能发布。
## 项目详情弹窗

“首次配置说明”在项目详情上方打开独立弹窗；关闭后保留项目详情和原位置。无脚本时仍可通过正常链接打开原配置说明页面，管理员权限要求保持不变。

项目列表的“查看详情”渐进增强为原生弹窗；无脚本时仍可打开项目地址。私有项目翻译中的 `detail` 保存简介、章节、截图引用与展示说明，正文截图仅接受当前项目拥有的静态媒体。未迁移的项目继续使用原详情渲染。弹窗按需读取受保护的项目页面，沿用现有登录、媒体权限与本机启动面板；关闭时取消加载并清理启动链接刷新任务。
