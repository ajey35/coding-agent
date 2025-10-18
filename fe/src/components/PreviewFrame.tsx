import { WebContainer } from '@webcontainer/api';
import { useEffect, useRef, useState } from 'react';
import { FileItem } from '../types';

// Helper — remove ANSI and control characters from process logs
function stripAnsi(input: string) {
  return input.replace(/\p{C}/gu, '');
}

interface PreviewFrameProps {
  files: FileItem[];
  webContainer?: WebContainer;
}

export function PreviewFrame({ files, webContainer }: PreviewFrameProps) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [devLogs, setDevLogs] = useState<string[]>([]);
  const startedRef = useRef(false);
  let devProcess: any;

  // Convert webcontainer URL → localhost fallback if blocked
  const getPreviewUrl = (originalUrl: string) => {
    try {
      const urlObj = new URL(originalUrl);
      if (
        urlObj.hostname.endsWith('preview.webcontainer.io') ||
        urlObj.hostname.endsWith('webcontainer-api.io')
      ) {
        return `http://localhost:5173${urlObj.pathname}${urlObj.search}${urlObj.hash}`;
      }
      return originalUrl;
    } catch {
      return originalUrl;
    }
  };

  // Handle iframe errors gracefully
  const handleIframeError = () => {
    console.warn('Preview iframe failed, switching to localhost fallback...');
    setError('Preview failed. Retrying with localhost...');
    setTimeout(() => {
      setError(null);
      setUrl(getPreviewUrl(url));
    }, 1000);
  };

  useEffect(() => {
    if (!webContainer) return;
    if (!files || files.length === 0) {
      console.log('Waiting for files to be mounted...');
      return;
    }
    if (startedRef.current) return;
    startedRef.current = true;

    const run = async () => {
      try {
        // 1️⃣ Setup server-ready listener BEFORE spawning
        webContainer.on('server-ready', (port: number, serverUrl: string) => {
          console.log('✅ server-ready:', port, serverUrl);
          setUrl(serverUrl);
        });

        // 2️⃣ Run npm install
        try {
          const installProcess = await webContainer.spawn('npm', ['install']);
          if (installProcess?.output) {
            installProcess.output.pipeTo(
              new WritableStream({
                write(rawData) {
                  const text = String(rawData);
                  const clean = stripAnsi(text).trim();
                  if (!clean || /^[-\\|/\s]+$/.test(clean)) return;
                  setDevLogs((logs) => [...logs, `[install] ${clean}`]);
                },
              })
            );
          }
          if (installProcess?.exit) await installProcess.exit;
        } catch (installErr) {
          console.warn('⚠️ npm install failed or skipped:', installErr);
        }

        // 3️⃣ Start Vite dev server
        devProcess = await webContainer.spawn('npm', ['run', 'dev']);
        if (devProcess?.output) {
          devProcess.output.pipeTo(
            new WritableStream({
              write(rawData) {
                const text = String(rawData);
                const clean = stripAnsi(text).trim();
                if (!clean || /^[-\\|/\s]+$/.test(clean)) return;
                const urlMatch = clean.match(/https?:\/\/[^\s)]+/);
                if (urlMatch) setUrl(urlMatch[0]);
                setDevLogs((logs) => [...logs, `[dev] ${clean}`]);
              },
            })
          );
        }
      } catch (err) {
        console.error('PreviewFrame error:', err);
        setError(String(err));
      }
    };

    run();

    // Cleanup on unmount
    return () => {
      try {
        if (devProcess?.kill) devProcess.kill();
      } catch {
        /* ignore */
      }
    };
  }, [webContainer, files]);

  // 🔹 Render UI
  return (
    <div className="h-full flex flex-col">
      {/* Status header */}
      <div className="bg-gray-800 text-xs text-gray-400 p-2 border-b border-gray-700">
        {url ? (
          <>
            <span className="text-green-400">Preview URL:</span>{' '}
            <a href={url} target="_blank" rel="noopener noreferrer" className="underline">
              {url}
            </a>
          </>
        ) : (
          <>Waiting for preview URL...</>
        )}
      </div>

      {/* Main Preview Area */}
      <div className="flex-1 relative bg-gray-900 rounded-b-lg">
        {!url && !error && (
          <div className="absolute inset-0 flex items-center justify-center text-gray-400">
            <div className="text-center">
              <p className="mb-2">Starting Vite dev server...</p>
              <p className="text-xs text-gray-500">
                {devLogs.length > 0 ? devLogs[devLogs.length - 1] : 'Installing dependencies...'}
              </p>
            </div>
          </div>
        )}

        {error && (
          <div className="absolute inset-0 flex items-center justify-center text-yellow-400">
            <div className="text-center">
              <p>{error}</p>
            </div>
          </div>
        )}

        {url && !error && (
          <>
            <iframe
              className="w-full h-full rounded-b-lg"
              src={url}
              onError={handleIframeError}
              allow="cross-origin-isolated; clipboard-read; clipboard-write;"
              referrerPolicy="no-referrer"
              sandbox="allow-forms allow-modals allow-popups allow-presentation allow-same-origin allow-scripts"
              loading="lazy"
              onLoad={(e) => {
                console.log('✅ Iframe loaded:', url);
                // Check if we can access the iframe content
                try {
                  const frame = e.target as HTMLIFrameElement;
                  // This will throw if we don't have access
                  if (frame.contentWindow?.location.href) {
                    console.log('🔒 Frame access OK');
                  }
                } catch (err) {
                  console.warn('🚫 Frame access denied, falling back to localhost...', err);
                  handleIframeError();
                }
              }}
            />
            {/* Quick actions */}
            <div className="absolute top-2 right-2 space-x-2">
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center px-2 py-1 text-xs bg-gray-800 hover:bg-gray-700 text-gray-300 rounded"
              >
                Open in New Tab
                <svg className="w-3 h-3 ml-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                </svg>
              </a>
              <button
                onClick={() => setUrl(getPreviewUrl(url))}
                className="px-2 py-1 text-xs bg-gray-800 hover:bg-gray-700 text-gray-300 rounded"
              >
                Try Localhost
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
