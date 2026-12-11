on run argv
  set sourceFile to POSIX file (item 1 of argv)
  set scriptSource to read sourceFile as «class utf8»
  if application id "com.omnigroup.OmniPlan4" is not running then error "请在本机打开 OmniPlan 施工计划。"
  tell application id "com.omnigroup.OmniPlan4"
    if (count of documents) is 0 then error "请在本机打开 OmniPlan 施工计划。"
    set projectFile to file of front document
    if projectFile is missing value then error "当前文档没有源文件。"
    if POSIX path of (projectFile as alias) is not (item 2 of argv) then error "请选中光谷润府原施工计划的窗口。"
    return evaluate javascript scriptSource
  end tell
end run
