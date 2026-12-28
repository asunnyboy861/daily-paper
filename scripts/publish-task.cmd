@echo off
chcp 65001 >nul
cd /d "%~dp0.."
if not exist logs mkdir logs
node scripts\publish.js >> logs\publish.log 2>&1
