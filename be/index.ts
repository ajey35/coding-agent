require("dotenv").config();
import express from "express";
import OpenAI from "openai";
import { BASE_PROMPT, getSystemPrompt } from "./prompt";
import { basePrompt as nodeBasePrompt } from "./defults/node";
import { basePrompt as reactBasePrompt } from "./defults/react";
import cors from "cors"
const app = express();
app.use(cors())
app.use(express.json())



// Use OPENAI_API_KEY from environment variables. Do not commit API keys to source control.
const openai = new OpenAI({
    apiKey: process.env.GEMINI_KEY,
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/"
});


app.post("/template", async (req, res) => {
    const prompt = req.body.prompt;
    console.log("prompt",prompt);
    
    const response = await openai.chat.completions.create({
        model: "gemini-2.0-flash",
        messages: [
          {"role": "system", "content": "Return either node or react based on what do you think this project should be. Only return a single word either 'node' or 'react'. Do not return anything extra"},
          {"role": "user", "content": prompt}
        ],
        stream: false,
      })
//   console.log("response",response);

//   console.log("answer",response.choices[0]?.message?.content);
  
    const answer = (response.choices[0]?.message)?.content; // react or node
    console.log("answer",answer);
    console.log("iff->",answer?.includes("react"));
    
    if (answer?.includes("react")) {
        res.json({
            prompts: [BASE_PROMPT, `Here is an artifact that contains all files of the project visible to you.\nConsider the contents of ALL files in the project.\n\n${reactBasePrompt}\n\nHere is a list of files that exist on the file system but are not being shown to you:\n\n  - .gitignore\n  - package-lock.json\n`],
            uiPrompts: [reactBasePrompt]
        })
        return;
    }

    if (answer === "node") {
        res.json({
            prompts: [`Here is an artifact that contains all files of the project visible to you.\nConsider the contents of ALL files in the project.\n\n${reactBasePrompt}\n\nHere is a list of files that exist on the file system but are not being shown to you:\n\n  - .gitignore\n  - package-lock.json\n`],
            uiPrompts: [nodeBasePrompt]
        })
        return;
    }

    res.status(403).json({message: "You cant access this"})
    return;

})


app.post("/chat", async (req, res) => {
    const messages = req.body.messages;
    const systemprompt = getSystemPrompt();

    if (!messages) {
        res.status(400).json({ error: 'Missing messages in request body' });
        return;
    }

    const apiMessages = [
        { role: 'system', content: systemprompt },
        ...(Array.isArray(messages) ? messages : [{ role: 'user', content: String(messages) }]),
    ];

    // Set headers for Server-Sent Events (SSE)
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Cache-Control');

    let response;
    try {
        response = await openai.chat.completions.create({
            model: "gemini-2.0-flash",
            messages: apiMessages,
            stream: true,
        });
    } catch (err: any) {
        console.error('OpenAI request error:', err?.message ?? err);
        if (!res.headersSent) {
            res.status(500).json({ error: 'OpenAI request failed', details: err?.message ?? String(err) });
        } else {
            res.write(`data: ${JSON.stringify({ error: 'OpenAI request failed' })}\n\n`);
            res.end();
        }
        return;
    }

    try {
        for await (const chunk of response) {
            const content = chunk?.choices?.[0]?.delta?.content;
            if (content) {
                // Send data in SSE format
                res.write(`data: ${JSON.stringify({ response: content })}\n\n`);
            }
        }
        // Send end signal
        res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
        res.end();
    } catch (error) {
        console.error('Streaming error:', error);
        try { res.write(`data: ${JSON.stringify({ error: 'Streaming failed' })}\n\n`); } catch (_) {}
        res.end();
    }
})

app.listen(3000,()=>{
    console.log("Backend running on http://localhost:3000");
    
});




// function cors(): any {
//     throw new Error("Function not implemented.");
// }
// async function main() {
//     const completion = await openai.chat.completions.create({
//       model: "gemini-2.0-flash",
//       messages: [
//         {"role": "system", "content": "Return either node or react based on what do you think this project should be. Only return a single word either 'node' or 'react'. Do not return anything extra"},
//         {"role": "user", "content": "Write Backend for todo app"}
//       ],
//       stream: true,
      
//     });
  
//     for await (const chunk of completion) {
//       console.log(chunk?.choices[0]?.delta.content)!;
//     }
//   }
  
//  main();
  
