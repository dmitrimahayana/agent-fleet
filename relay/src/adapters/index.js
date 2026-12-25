import slack from './slack.js';
import discord from './discord.js';
import telegram from './telegram.js';
import email from './email.js';
import jira from './jira.js';
import github from './github.js';
import glitchtip from './glitchtip.js';
import grafana from './grafana.js';
import githubapp from './githubapp.js';

export const adapters = Object.fromEntries([slack, discord, telegram, email, jira, github, glitchtip, grafana, githubapp].map((a) => [a.name, a]));
