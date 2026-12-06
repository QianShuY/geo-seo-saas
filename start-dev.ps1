Write-Host "正在启动 星枢 GEO (SEO + GEO 商业 SaaS)..." -ForegroundColor Cyan

# 启动后端 (端口 8000)
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd d:\工作区\geo-seo-saas\backend; .\.venv\Scripts\uvicorn.exe app.main:app --host 0.0.0.0 --port 8000 --reload"

# 启动前端 (端口 3000)
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd d:\工作区\geo-seo-saas\frontend; npm run dev"

Write-Host "启动指令已发出！" -ForegroundColor Green
Write-Host "前端工作台：http://localhost:3000" -ForegroundColor Yellow
Write-Host "后端接口文档：http://localhost:8000/docs" -ForegroundColor Yellow
Write-Host "默认体验账号：admin@xingshu.cn / admin123456" -ForegroundColor Cyan
