// Load environment variables from .env file - this is to hide the api key and other sensitive information
require('dotenv').config();

// Import required modules - for google apis and authentication
const path = require('path'); // For handling file paths
const process = require('process');  // For accessing environment variables and other process-related information
const { authenticate } = require('@google-cloud/local-auth'); // For authenticating with Google APIs - OAuth
const { google } = require('googleapis'); // For accessing Google APIs - Gmail API

// Use to be this for read now to mdify - const SCOPES = ['https://www.googleapis.com/auth/gmail.readonly']; // Define the required scopes for Gmail API access
const SCOPES = ['https://www.googleapis.com/auth/gmail.modify']; // Define the required scopes for Gmail API access - read and modify emails
const CREDENTIALS_PATH = path.join(process.cwd(), 'credentials.json'); // Path to the credentials file for Google API authentication

// Import the required modules for OPENAI API
const OpenAI = require('openai'); // For accessing OpenAI API
const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
}); // Initialize OpenAI client with API key from environment variables

// Function to classify email using OpenAI API
async function classifyEmail(email) {
  const response = await openai.responses.create({
    model: 'gpt-4.1-mini',
    input: [
      {
        role: 'system',
        content: `
You are an email triage assistant.
Classify each email carefully.
Do not invent facts.
If unsure, choose "unknown" or low confidence.
        `.trim(),
      },
      {
        role: 'user',
        content: `
From: ${email.from}
Subject: ${email.subject}
Date: ${email.date}

Body:
${email.body}
        `.trim(),
      },
    ],
    text: {
      format: {
        type: 'json_schema',
        name: 'email_triage',
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            category: {
              type: 'string',
              enum: ['urgent', 'important', 'routine', 'marketing', 'spam', 'unknown']
            },
            priority: {
              type: 'integer',
              minimum: 1,
              maximum: 5
            },
            requires_response: {
              type: 'boolean'
            },
            summary: {
              type: 'string'
            },
            suggested_action: {
              type: 'string',
              enum: ['reply', 'review', 'archive', 'ignore']
            },
            confidence: {
              type: 'number',
              minimum: 0,
              maximum: 1
            }
          },
          required: [
            'category',
            'priority',
            'requires_response',
            'summary',
            'suggested_action',
            'confidence'
          ]
        },
        strict: true
      }
    }
  });

  return JSON.parse(response.output_text);
}

// main()
function getHeader(headers, name) {
  return headers.find(h => h.name.toLowerCase() === name.toLowerCase())?.value || '';
}

function decodeBase64Url(data) {
  if (!data) return '';
  const base64 = data.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(base64, 'base64').toString('utf8');
}

function extractPlainText(payload) {
  if (!payload) return '';

  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }

  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }

  if (payload.parts?.length) {
    for (const part of payload.parts) {
      const text = extractPlainText(part);
      if (text) return text;
    }
  }

  return '';
}

async function main() {
  const auth = await authenticate({
    scopes: SCOPES,
    keyfilePath: CREDENTIALS_PATH,
  });

  const gmail = google.gmail({ version: 'v1', auth });

  const listRes = await gmail.users.messages.list({
    userId: 'me',
    maxResults: 5,
    q: 'in:inbox is:unread',
  });

  const messages = listRes.data.messages || [];

  if (messages.length === 0) {
    console.log('No messages found.');
    return;
  }

// Process each message - fetch details, extract headers and body, classify using OpenAI API
  for (const message of messages) {
    const msgRes = await gmail.users.messages.get({
      userId: 'me',
      id: message.id,
      format: 'full',
    });

    const payload = msgRes.data.payload || {};
    const headers = payload.headers || [];
    const body = extractPlainText(payload);

    const email = {
      from: getHeader(headers, 'From'),
      subject: getHeader(headers, 'Subject'),
      date: getHeader(headers, 'Date'),
      body: body.slice(0, 4000),
    };

    const triage = await classifyEmail(email);

    console.log('-------------------------');
    console.log('From:', email.from);
    console.log('Subject:', email.subject);
    console.log('Date:', email.date);
    console.log('Body Preview:', email.body.slice(0, 300));
    console.log('Triage:', triage);
  }
}

main().catch(console.error);