const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const path = require('path');
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const { autoUpdater } = require('electron-updater');

let progressWindow = null;

// Configure autoUpdater
autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = true;
autoUpdater.logger = console;

autoUpdater.on('checking-for-update', () => {
    console.log('[Auto-Updater] Checking for update...');
});

autoUpdater.on('update-available', (info) => {
    console.log('[Auto-Updater] Update available:', info.version);
    if (mainWindow) {
        mainWindow.webContents.send('update-status', { status: 'update-available' });
        dialog.showMessageBox(mainWindow, {
            type: 'info',
            title: 'Gym Ease Update Available',
            message: `A new version of Gym Ease (${info.version}) is available.`,
            detail: 'Would you like to download it now?',
            buttons: ['Download Now', 'Later']
        }).then((result) => {
            if (result.response === 0) {
                console.log('[Auto-Updater] User approved download. Starting download...');
                
                if (!progressWindow) {
                    progressWindow = new BrowserWindow({
                        width: 400,
                        height: 220,
                        modal: true,
                        parent: mainWindow,
                        resizable: false,
                        closable: false,
                        frame: false,
                        alwaysOnTop: true,
                        backgroundColor: '#171717',
                        webPreferences: {
                            nodeIntegration: true,
                            contextIsolation: false
                        }
                    });

                    // Strictly lock down the app during download
                    progressWindow.on('blur', () => {
                        if (progressWindow) progressWindow.focus();
                    });
                    
                    const html = `
                    <!DOCTYPE html>
                    <html>
                    <head>
                      <style>
                        body { font-family: 'Segoe UI', sans-serif; background: #171717; color: white; display: flex; flex-direction: column; justify-content: center; align-items: center; height: 100vh; margin: 0; }
                        .title { font-size: 1.2rem; font-weight: bold; margin-bottom: 20px; letter-spacing: 2px; }
                        progress { width: 80%; height: 15px; border-radius: 4px; }
                        progress::-webkit-progress-bar { background-color: #333; border-radius: 4px; }
                        progress::-webkit-progress-value { background-color: #fff; border-radius: 4px; }
                        #text { margin-bottom: 10px; font-size: 0.9rem; color: #ccc; text-align: center; padding: 0 20px; }
                      </style>
                    </head>
                    <body>
                      <div class="title">GYM EASE UPDATE</div>
                      <div id="text">Starting download...</div>
                      <progress id="bar" value="0" max="100"></progress>
                      <script>
                        const { ipcRenderer } = require('electron');
                        ipcRenderer.on('progress', (e, percent) => {
                          document.getElementById('text').innerText = 'Downloading Update... ' + Math.floor(percent) + '%';
                          document.getElementById('bar').value = percent;
                        });
                        ipcRenderer.on('progress-done', () => {
                          document.getElementById('text').innerText = 'Installing update... Restarting app...';
                          document.getElementById('bar').value = 100;
                        });
                      </script>
                    </body>
                    </html>
                    `;
                    progressWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
                }
                
                autoUpdater.downloadUpdate();
            }
        });
    }
});

autoUpdater.on('update-not-available', (info) => {
    console.log('[Auto-Updater] Update not available.');
    if (mainWindow) {
        mainWindow.webContents.send('update-status', { status: 'no-update' });
    }
});

autoUpdater.on('error', (err) => {
    console.error('[Auto-Updater] Error:', err);
    if (mainWindow) {
        mainWindow.setProgressBar(-1);
        mainWindow.webContents.send('update-status', { status: 'error', message: err.message });
    }
    if (progressWindow) {
        progressWindow.destroy(); // force destroy if error
        progressWindow = null;
    }
});

autoUpdater.on('download-progress', (progressObj) => {
    console.log(`[Auto-Updater] Download speed: ${progressObj.bytesPerSecond} - Downloaded ${progressObj.percent}%`);
    if (mainWindow) {
        mainWindow.setProgressBar(progressObj.percent / 100);
    }
    if (progressWindow) {
        progressWindow.webContents.send('progress', progressObj.percent);
    }
});

function promptRestart() {
    if (!mainWindow) {
        autoUpdater.quitAndInstall();
        return;
    }
    dialog.showMessageBox(mainWindow, {
        type: 'info',
        title: 'Gym Ease Update Ready',
        message: 'A new version of Gym Ease has been downloaded.',
        detail: 'Restart the application now to apply the update and enjoy the latest features!',
        buttons: ['Restart Now', 'Remind me in 5 minutes']
    }).then((result) => {
        if (result.response === 0) {
            autoUpdater.quitAndInstall();
        } else {
            console.log('[Auto-Updater] User deferred restart. Reminding in 5 minutes.');
            setTimeout(promptRestart, 5 * 60 * 1000);
        }
    });
}

autoUpdater.on('update-downloaded', (info) => {
    console.log('[Auto-Updater] Update downloaded; prompting user.');
    if (mainWindow) mainWindow.setProgressBar(-1); // remove progress bar from taskbar
    
    if (progressWindow) {
        progressWindow.close();
        progressWindow = null;
    }
    
    promptRestart();
});

ipcMain.on('restart-app', () => {
    autoUpdater.quitAndInstall();
});

ipcMain.on('check-for-updates', () => {
    console.log('[Auto-Updater] Manual check requested from renderer');
    autoUpdater.checkForUpdatesAndNotify().catch(err => {
        console.error('[Auto-Updater] Manual check failed:', err);
    });
});

let mainWindow;
let nextServerProcess;
let isShuttingDown = false;

// ✅ Override app name in dev so AppData path is correct
if (!app.isPackaged) {
    app.setName('gym-ease-nextjs');
}

// Single Instance Lock
const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
    app.quit();
    process.exit(0);
} else {
    app.on('second-instance', (event, commandLine, workingDirectory) => {
        if (mainWindow) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.focus();

            dialog.showMessageBox(mainWindow, {
                type: 'info',
                title: 'Gym Ease Terminal',
                message: 'Gym Ease is already running.',
                detail: 'The existing session has been brought to focus for you. Have a productive workout!',
                buttons: ['OK']
            });
        }
    });

    const userDataPath = app.getPath('userData');
    const dbPath = path.join(userDataPath, 'gym_ease.db');
    const dbConfigPath = path.join(userDataPath, 'db-config.json');

    // ✅ Root of the Next.js project (one level up from electron/ folder)
    const projectRoot = path.join(__dirname, '..');

    function readSavedDatabaseProvider() {
        try {
            if (fs.existsSync(dbConfigPath)) {
                const parsed = JSON.parse(fs.readFileSync(dbConfigPath, 'utf8'));
                if (parsed && (parsed.provider === 'sqlite' || parsed.provider === 'neon')) {
                    return parsed.provider;
                }
            }
        } catch (err) {
            console.error('Failed to read db-config.json:', err.message);
        }

        // Legacy Electron upgrade fallback: non-empty gym_ease.db defaults to sqlite
        try {
            if (fs.existsSync(dbPath) && fs.statSync(dbPath).size > 0) {
                return 'sqlite';
            }
        } catch {
            // ignore
        }

        return null;
    }

    function ensureDatabase() {
        if (!fs.existsSync(dbPath)) {
            console.log('Database not found in AppData, checking for template...');
        }
        console.log('Database Path:', dbPath);
    }

    let backupInterval = null;

    function backupDatabase() {
        try {
            if (readSavedDatabaseProvider() !== 'sqlite') return;
            if (!fs.existsSync(dbPath)) return;

            const documentsPath = app.getPath('documents');
            const backupDir = path.join(documentsPath, 'GymEase_Backups');
            fs.mkdirSync(backupDir, { recursive: true });

            const backupPath = path.join(
                backupDir,
                `gym_ease_backup_${new Date().toISOString().replace(/[:.]/g, '-')}.db`
            );

            try {
                const fd = fs.openSync(dbPath, 'r');
                fs.closeSync(fd);
                fs.copyFileSync(dbPath, backupPath);
                console.log('Database backed up:', backupPath);

                // Rotation logic: Keep latest 5
                const files = fs.readdirSync(backupDir)
                    .filter(f => f.startsWith('gym_ease_backup_') && f.endsWith('.db'))
                    .map(f => ({
                        name: f,
                        time: fs.statSync(path.join(backupDir, f)).mtimeMs
                    }))
                    .sort((a, b) => b.time - a.time); // newest first

                const toDelete = files.slice(5); // keep top 5, delete rest
                for (const file of toDelete) {
                    fs.unlinkSync(path.join(backupDir, file.name));
                    console.log('Deleted old backup:', file.name);
                }
            } catch (cleanupErr) {
                console.error('Backup cleanup failed:', cleanupErr.message);
            }

        } catch (err) {
            console.error('Backup failed:', err);
        }
    }

    function startAutoBackup() {
        backupDatabase();
        backupInterval = setInterval(backupDatabase, 30 * 60 * 1000);
        console.log('Automatic backup started (every 30 minutes)');
    }

    function stopAutoBackup() {
        if (backupInterval) {
            clearInterval(backupInterval);
            backupInterval = null;
            console.log('Automatic backup stopped');
        }
    }

    function clearPort(port) {
        if (process.platform === 'win32') {
            try {
                execSync(
                    `for /f "tokens=5" %a in ('netstat -aon ^| find ":${port}"') do taskkill /PID %a /F`,
                    { stdio: 'ignore', shell: true }
                );
                console.log(`Cleared port ${port}`);
            } catch (e) { }
        } else {
            try {
                execSync(`lsof -ti:${port} | xargs kill -9`, { stdio: 'ignore', shell: true });
            } catch (e) { }
        }
    }

    let activeJwtSecret = '';
    let autoReminderTimeout = null;
    let autoReminderInterval = null;

    function stopAutoReminderScheduler() {
        if (autoReminderTimeout) {
            clearTimeout(autoReminderTimeout);
            autoReminderTimeout = null;
        }
        if (autoReminderInterval) {
            clearInterval(autoReminderInterval);
            autoReminderInterval = null;
        }
    }

    function runElectronAutoReminderBatch(port) {
        if (!activeJwtSecret || isShuttingDown) return;

        const payload = JSON.stringify({ trigger: 'electron' });
        const req = http.request(
            {
                hostname: '127.0.0.1',
                port,
                path: '/api/messages/cron',
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(payload),
                    'x-cron-secret': activeJwtSecret,
                },
            },
            (res) => {
                let raw = '';
                res.on('data', (chunk) => { raw += chunk; });
                res.on('end', () => {
                    if (res.statusCode && res.statusCode >= 400) {
                        console.warn('[Auto-Reminder] Cron endpoint returned HTTP', res.statusCode, raw.slice(0, 200));
                        return;
                    }
                    try {
                        const data = JSON.parse(raw || '{}');
                        if (res.statusCode === 200 && (data.sentCount > 0 || data.creditsExhausted)) {
                            console.log('[Auto-Reminder] Batch result:', data.sentCount, 'sent,', data.skippedCount, 'skipped');
                            if (mainWindow && !mainWindow.isDestroyed()) {
                                mainWindow.webContents.send('auto-reminder-result', data);
                            }
                        }
                    } catch (parseErr) {
                        console.error('[Auto-Reminder] Failed parsing response:', parseErr.message);
                    }
                });
            }
        );

        req.on('error', (err) => {
            console.error('[Auto-Reminder] Request failed:', err.message);
        });
        req.write(payload);
        req.end();
    }

    function startAutoReminderScheduler(port) {
        stopAutoReminderScheduler();
        const initialDelayMs = Number(process.env.GYMEASE_AUTO_REMINDER_DELAY_MS) || 10 * 60 * 1000;
        console.log(`[Auto-Reminder] Scheduled initial check in ${Math.round(initialDelayMs / 1000)}s`);

        autoReminderTimeout = setTimeout(() => {
            runElectronAutoReminderBatch(port);
            autoReminderInterval = setInterval(() => {
                runElectronAutoReminderBatch(port);
            }, 60 * 60 * 1000);
        }, initialDelayMs);
    }

    const startNextServer = () => {
        return new Promise((resolve, reject) => {
            const port = 3000;

            clearPort(port);

            setTimeout(() => {

                // Check if server already running
                const req = http.get(`http://localhost:${port}`, (res) => {
                    console.log('Server already running, reusing.');
                    try {
                        let resolvedSecret = (process.env.CRON_SECRET || process.env.JWT_SECRET || '').trim();
                        if (!resolvedSecret && !app.isPackaged) {
                            const envLocalPath = path.join(projectRoot, '.env.local');
                            if (fs.existsSync(envLocalPath)) {
                                const envRaw = fs.readFileSync(envLocalPath, 'utf8');
                                const cronMatch = envRaw.match(/^\s*CRON_SECRET\s*=\s*(.+)\s*$/m);
                                const jwtMatch = envRaw.match(/^\s*JWT_SECRET\s*=\s*(.+)\s*$/m);
                                const rawVal = (cronMatch?.[1] || jwtMatch?.[1] || '').trim();
                                resolvedSecret = rawVal.replace(/^(['"])(.*)\1$/, '$2').trim();
                            }
                        }
                        if (!resolvedSecret) {
                            const secretPath = path.join(userDataPath, 'secret.key');
                            if (fs.existsSync(secretPath)) {
                                resolvedSecret = fs.readFileSync(secretPath, 'utf8').trim();
                            }
                        }
                        activeJwtSecret = resolvedSecret;
                    } catch { /* ignore */ }
                    resolve(port);
                });

                req.on('error', () => {
                    console.log('Starting Next.js server...');

                    const isDev = !app.isPackaged;
                    let cmd, args, cwd;

                    if (isDev) {
                        cmd = 'node';
                        args = [
                            path.join(projectRoot, 'node_modules', 'next', 'dist', 'bin', 'next'),
                            'dev'
                        ];
                        cwd = projectRoot;
                    } else {
                        const serverPath = path.join(process.resourcesPath, 'standalone', 'server.js');
                        // Use Electron's own node runtime in packaged mode
                        cmd = process.execPath;
                        args = [serverPath];
                        cwd = path.join(process.resourcesPath, 'standalone');
                    }

                    // Generate or load JWT secret
                    let jwtSecret;
                    const secretPath = path.join(userDataPath, 'secret.key');
                    // Ensure userData directory exists
                    if (!fs.existsSync(userDataPath)) {
                        fs.mkdirSync(userDataPath, { recursive: true });
                    }

                    if (fs.existsSync(secretPath)) {
                        jwtSecret = fs.readFileSync(secretPath, 'utf8').trim();
                        console.log('Using stored JWT_SECRET');
                    } else {
                        jwtSecret = require('crypto').randomBytes(32).toString('hex');
                        fs.writeFileSync(secretPath, jwtSecret, 'utf8');
                        console.log('Generated new JWT_SECRET');
                    }
                    activeJwtSecret = jwtSecret;

                    const env = {
                        ...process.env,
                        GYMEASE_RUNTIME: 'electron',
                        GYMEASE_CONFIG_DIR: userDataPath,
                        DB_PATH: dbPath,
                        PORT: port,
                        HOSTNAME: '127.0.0.1',
                        ELECTRON_RUN_AS_NODE: '1', // Critical for using process.execPath as node
                        JWT_SECRET: jwtSecret,
                        CRON_SECRET: jwtSecret,
                    };

                    nextServerProcess = spawn(cmd, args, {
                        cwd,
                        env,
                        shell: false,
                        detached: false,
                    });

                    // ✅ FIX: Guard flag so resolve is only called ONCE
                    let resolved = false;

                    nextServerProcess.stdout.on('data', (data) => {
                        const msg = data.toString();
                        console.log(`Next.js: ${msg}`);

                        // ✅ Resolve on Ready signal — only once
                        if (!resolved && (msg.includes('Ready in') || msg.includes('started server on'))) {
                            resolved = true;
                            console.log('Next.js server is ready!');
                            setTimeout(() => resolve(port), 500); // small buffer after ready
                        }
                    });

                    nextServerProcess.stderr.on('data', (data) => {
                        const msg = data.toString();
                        console.error(`Next.js Error: ${msg}`);

                        // Suppress non-critical errors
                        if (
                            msg.includes('EADDRINUSE') ||
                            msg.includes('ExperimentalWarning') ||
                            msg.includes('DeprecationWarning') ||
                            msg.includes('punycode')
                        ) {
                            console.log('Suppressed non-critical error:', msg.trim());
                            return;
                        }

                        if (
                            msg.includes('MODULE_NOT_FOUND') ||
                            msg.includes('dependency missing') ||
                            msg.includes('Cannot find module') ||
                            msg.includes('FAILED TO LOAD better-sqlite3') ||
                            msg.includes('Database dependency missing') ||
                            msg.includes('JWT_SECRET environment variable is missing')
                        ) {
                            dialog.showErrorBox('Backend Error', msg);
                        }
                    });

                    nextServerProcess.on('close', (code) => {
                        if (!isShuttingDown && code !== 0 && code !== null) {
                            dialog.showErrorBox(
                                'Server Stopped',
                                `Next.js process exited with code ${code}.`
                            );
                        }
                    });

                    // ✅ Fallback: if stdout never fires Ready, resolve after 15s
                    setTimeout(() => {
                        if (!resolved) {
                            resolved = true;
                            console.log('Fallback resolve after 15s timeout');
                            resolve(port);
                        }
                    }, 15000);
                });

            }, 300);
        });
    };

    function killNextServer() {
        if (!nextServerProcess || nextServerProcess.killed) return;

        console.log('Force killing Next.js server...');

        if (process.platform === 'win32') {
            try {
                execSync(`taskkill /PID ${nextServerProcess.pid} /T /F`, { stdio: 'ignore' });
            } catch (e) {
                console.error('Taskkill by PID failed:', e.message);
            }
            try {
                execSync(
                    `for /f "tokens=5" %a in ('netstat -aon ^| find ":3000"') do taskkill /PID %a /F`,
                    { stdio: 'ignore', shell: true }
                );
            } catch (e) { }
        } else {
            try {
                process.kill(-nextServerProcess.pid, 'SIGKILL');
            } catch (e) { }
        }

        nextServerProcess = null;
    }

    function fastQuit() {
        if (isShuttingDown) return;
        isShuttingDown = true;
        console.log('Fast-quitting Gym Ease...');
        stopAutoBackup();
        stopAutoReminderScheduler();
        killNextServer();
        setTimeout(() => {
            app.exit(0);
        }, 500);
    }

    ipcMain.on('database-mode-changed', (_event, provider) => {
        console.log('[DB Mode] Switched to:', provider);
        if (provider === 'sqlite') {
            ensureDatabase();
            if (!backupInterval) {
                startAutoBackup();
            }
        } else {
            stopAutoBackup();
        }
    });

    app.whenReady().then(async () => {
        if (readSavedDatabaseProvider() === 'sqlite') {
            ensureDatabase();
            startAutoBackup();
        } else {
            console.log('Skipping local SQLite auto-backup (provider:', readSavedDatabaseProvider() || 'unconfigured', ')');
        }

        // Check for updates on startup if packaged
        if (app.isPackaged) {
            autoUpdater.checkForUpdatesAndNotify().catch((err) => {
                console.error('[Auto-Updater] Failed to check for updates:', err);
            });
        }

        mainWindow = new BrowserWindow({
            width: 1280,
            height: 800,
            show: true,
            backgroundColor: '#171717',
            webPreferences: {
                nodeIntegration: false,
                contextIsolation: true,
                preload: path.join(__dirname, 'preload.js'),
            },
            title: 'Gym Ease'
        });

        // ✅ Splash screen shown instantly
        mainWindow.loadURL(
            'data:text/html,<!DOCTYPE html><html><head><style>*{margin:0;padding:0}body{background:%23171717;display:flex;align-items:center;justify-content:center;height:100vh;flex-direction:column;gap:20px;font-family:Segoe UI,sans-serif;color:white}.logo{font-size:2.2rem;font-weight:700;letter-spacing:8px}.sub{font-size:0.7rem;letter-spacing:4px;color:%23555}.bar{width:120px;height:2px;background:%23222;border-radius:2px;overflow:hidden}.fill{height:100%;background:white;animation:l 8s ease-in-out forwards}@keyframes l{0%{width:0%}50%{width:70%}90%{width:92%}100%{width:100%}}</style></head><body><div class=logo>GYM EASE</div><div class=sub>LOADING YOUR WORKSPACE</div><div class=bar><div class=fill></div></div></body></html>'
        );

        if (!app.isPackaged) {
            mainWindow.webContents.openDevTools();
        }

        // ✅ Start server — load real app once ready signal fires
        try {
            const port = await startNextServer();
            console.log(`Loading app on port ${port}`);
            mainWindow.loadURL(`http://localhost:${port}`);
            startAutoReminderScheduler(port);
        } catch (err) {
            console.error('Failed to start server:', err.message);
            dialog.showErrorBox('Startup Failed', 'Could not start the Gym Ease server. Please restart the app.');
            fastQuit();
        }

        app.on('activate', () => {
            if (BrowserWindow.getAllWindows().length === 0) {
                mainWindow.loadURL(`http://localhost:3000`);
            }
        });
    });

    /* ================== APP SHUTDOWN HANDLERS ================== */

    app.on('window-all-closed', () => {
        if (process.platform !== 'darwin') {
            fastQuit();
        }
    });

    app.on('before-quit', () => {
        fastQuit();
    });

    process.on('exit', () => {
        killNextServer();
    });

    process.on('SIGINT', () => {
        fastQuit();
    });

    process.on('SIGTERM', () => {
        fastQuit();
    });
}