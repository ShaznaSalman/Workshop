@echo off
title Workshop
cd /d "%~dp0"
node launch.js
if errorlevel 1 pause
