import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { StepsList } from '../components/StepsList';
import { FileExplorer } from '../components/FileExplorer';
import { TabView } from '../components/TabView';
import { CodeEditor } from '../components/CodeEditor';
import { PreviewFrame } from '../components/PreviewFrame';
import { Step, FileItem, StepType } from '../types';
import axios from 'axios';
import { BACKEND_URL } from '../config';
import { parseXml } from '../steps';
import { useWebContainer } from '../hooks/useWebContainer';
// import { FileNode } from '@webcontainer/api';
import { Loader } from '../components/Loader';


export function Builder() {
  const location = useLocation();
  const { prompt } = location.state as { prompt: string };
  const [userPrompt, setPrompt] = useState("");
  const [llmMessages, setLlmMessages] = useState<{role: "user" | "assistant", content: string;}[]>([]);
  const [loading, setLoading] = useState(false);
  const [templateSet, setTemplateSet] = useState(false);
  const webcontainer = useWebContainer();

  const [currentStep, setCurrentStep] = useState(1);
  const [activeTab, setActiveTab] = useState<'code' | 'preview'>('code');
  const [selectedFile, setSelectedFile] = useState<FileItem | null>(null);
  
  const [steps, setSteps] = useState<Step[]>([]);

  const [files, setFiles] = useState<FileItem[]>([]);

  useEffect(() => {
    const originalFiles = [...files];
    let updateHappened = false;
    steps
      .filter(({ status }) => status === "pending")
      .forEach((step) => {
        updateHappened = true;
        if (step?.type === StepType.CreateFile) {
          const parsedPath = step.path?.split("/") ?? [];
           // Use the originalFiles reference so modifications persist
           let currentFileStructure = originalFiles;

          let currentFolder = "";
          let remaining = [...parsedPath];

          while (remaining.length) {
            currentFolder = `${currentFolder}/${remaining[0]}`;
            const currentFolderName = remaining[0];
            remaining = remaining.slice(1);

            if (!remaining.length) {
              // final file
              const file = currentFileStructure.find((x) => x.path === currentFolder);
              if (!file) {
                currentFileStructure.push({
                  name: currentFolderName,
                  type: "file",
                  path: currentFolder,
                  content: step.code,
                });
              } else {
                file.content = step.code;
              }
            } else {
              // in a folder
              const folder = currentFileStructure.find((x) => x.path === currentFolder);
              if (!folder) {
                currentFileStructure.push({
                  name: currentFolderName,
                  type: "folder",
                  path: currentFolder,
                  children: [],
                });
              }

              // descend into folder children
              const found = currentFileStructure.find((x) => x.path === currentFolder)!;
              currentFileStructure = found.children!;
            }
          }
        }
      });

    if (updateHappened) {
      setFiles(originalFiles);
      setSteps((steps) =>
        steps.map((s: Step) => ({
          ...s,
          status: "completed",
        }))
      );
    }
  }, [steps, files]);

  useEffect(() => {
    const createMountStructure = (files: FileItem[]): Record<string, unknown> => {
      const mountStructure: Record<string, unknown> = {};
  
  const processFile = (file: FileItem, isRootFolder: boolean) => {
        if (file.type === 'folder') {
          // For folders, create a directory entry
          (mountStructure as Record<string, unknown>)[file.name] = {
            directory: file.children
              ? Object.fromEntries(file.children.map((child) => [child.name, processFile(child, false)]))
              : {},
          };
        } else if (file.type === 'file') {
          if (isRootFolder) {
            (mountStructure as Record<string, unknown>)[file.name] = {
              file: {
                contents: file.content || "",
              },
            };
          } else {
            // For files, create a file entry with contents
            return {
              file: {
                contents: file.content || "",
              },
            };
          }
        }
  
        return mountStructure[file.name];
      };
  
      // Process each top-level file/folder
  files.forEach((file) => processFile(file, true));
  
      return mountStructure;
    };
  
    const mountStructure = createMountStructure(files);
  
    // Mount the structure if WebContainer is available
    console.log(mountStructure);
    if (webcontainer) (webcontainer as { mount: (m: Record<string, unknown>) => void }).mount(mountStructure);
  }, [files, webcontainer]);

  useEffect(() => {
    const init = async () => {
      const response = await axios.post(`${BACKEND_URL}/template`, {
        prompt: prompt.trim(),
      });
      setTemplateSet(true);

      const { prompts, uiPrompts } = response.data;

      // assign unique ids to parsed steps to avoid duplicate keys
      const parsed = parseXml(typeof uiPrompts !== 'undefined' ? uiPrompts[0] : '');
      setSteps((prev) => {
        const maxId = prev.length ? Math.max(...prev.map((s) => s.id)) : 0;
        let nextId = maxId + 1;
        const mapped = parsed.map((x) => ({ ...x, id: nextId++, status: 'pending' as Step['status'] }));
        return [...prev, ...mapped];
      });

      setLoading(true);
      // stream the response from the backend (SSE) and accumulate the assistant content
      let assistantAccumulator = '';
      try {
        await streamChat(
          [...prompts, prompt].map((content) => ({ role: 'user', content })),
          (chunk) => {
            assistantAccumulator += chunk;
          }
        );

        setSteps((s) => {
          const parsed2 = parseXml(assistantAccumulator || '');
          const maxId = s.length ? Math.max(...s.map((st) => st.id)) : 0;
          let nextId = maxId + 1;
          const mapped2 = parsed2.map((x) => ({ ...x, id: nextId++, status: 'pending' as Step['status'] }));
          return [...s, ...mapped2];
        });

        setLlmMessages([...prompts, prompt].map((content) => ({ role: 'user', content })));
        setLlmMessages((x) => [...x, { role: 'assistant', content: assistantAccumulator }]);
      } finally {
        setLoading(false);
      }
    };

    init();
  }, [prompt]);

  // Helper to POST to /chat and read SSE stream chunks.
  async function streamChat(messages: { role: string; content: string }[], onChunk: (chunk: string) => void) {
    const res = await fetch(`${BACKEND_URL}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages }),
    });

    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Chat request failed: ${res.status} ${txt}`);
    }

    const reader = res.body?.getReader();
    if (!reader) throw new Error('No response body');

    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (value) {
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const part of parts) {
          const trimmed = part.trim();
          if (!trimmed) continue;
          // handle multiple lines in a part
          const lines = trimmed.split('\n');
          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const payload = line.replace(/^data:\s*/, '');
            try {
              const obj = JSON.parse(payload);
              if (obj.response) {
                onChunk(obj.response);
              }
              if (obj.done) {
                return;
              }
              if (obj.error) {
                throw new Error(String(obj.error));
              }
            } catch {
              console.error('Failed to parse SSE payload', payload);
            }
          }
        }
      }
      if (done) break;
    }

    // process any remaining buffered data
    if (buffer) {
      const lines = buffer.split('\n');
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const payload = line.replace(/^data:\s*/, '');
        try {
          const obj = JSON.parse(payload);
          if (obj.response) onChunk(obj.response);
        } catch {
          // ignore
        }
      }
    }
  }

  return (
    <div className="min-h-screen bg-gray-900 flex flex-col">
      <header className="bg-gray-800 border-b border-gray-700 px-6 py-4">
        <h1 className="text-xl font-semibold text-gray-100">Website Builder</h1>
        <p className="text-sm text-gray-400 mt-1">Prompt: {prompt}</p>
      </header>
      
      <div className="flex-1 overflow-hidden">
        <div className="h-full grid grid-cols-4 gap-6 p-6">
          <div className="col-span-1 space-y-6 overflow-auto">
            <div>
              <div className="max-h-[75vh] overflow-scroll">
                <StepsList
                  steps={steps}
                  currentStep={currentStep}
                  onStepClick={setCurrentStep}
                />
              </div>
              <div>
                <div className='flex'>
                  <br />
                  {(loading || !templateSet) && <Loader />}
                  {!(loading || !templateSet) && <div className='flex'>
                    <textarea value={userPrompt} onChange={(e) => {
                    setPrompt(e.target.value)
                  }} className='p-2 w-full'></textarea>
                  <button onClick={async () => {
                    const newMessage = { role: 'user', content: userPrompt } as const;

                    setLoading(true);
                    let assistantAccumulator = '';
                    try {
                      await streamChat([...llmMessages, newMessage], (chunk) => {
                        assistantAccumulator += chunk;
                      });

                      setLlmMessages(x => [...x, newMessage]);
                      setLlmMessages(x => [...x, { role: 'assistant', content: assistantAccumulator }]);

                      setSteps((s) => {
                        const parsed3 = parseXml(assistantAccumulator || '');
                        const maxId = s.length ? Math.max(...s.map((st) => st.id)) : 0;
                        let nextId = maxId + 1;
                        const mapped3 = parsed3.map((x) => ({ ...x, id: nextId++, status: 'pending' as Step['status'] }));
                        return [...s, ...mapped3];
                      });
                    } finally {
                      setLoading(false);
                    }

                  }} className='bg-purple-400 px-4'>Send</button>
                  </div>}
                </div>
              </div>
            </div>
          </div>
          <div className="col-span-1">
              <FileExplorer 
                files={files} 
                onFileSelect={setSelectedFile}
              />
            </div>
          <div className="col-span-2 bg-gray-900 rounded-lg shadow-lg p-4 h-[calc(100vh-8rem)]">
            <TabView activeTab={activeTab} onTabChange={setActiveTab} />
            <div className="h-[calc(100%-4rem)]">
              {activeTab === 'code' ? (
                <CodeEditor file={selectedFile} />
              ) : webcontainer ? (
                <PreviewFrame webContainer={webcontainer} files={files} />
              ) : (
                <div className="text-gray-400">Preview unavailable</div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}