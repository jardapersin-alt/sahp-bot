// ╔══════════════════════════════════════════════════════╗
// ║  SAHP Bot — bot/index.js                            ║
// ║  San Andreas Highway Patrol                         ║
// ║  Pouze notifikace — duty se spravuje na webu        ║
// ╚══════════════════════════════════════════════════════╝
const { Client, GatewayIntentBits, SlashCommandBuilder,
        EmbedBuilder, REST, Routes, Events, ActivityType,
        PermissionFlagsBits } = require('discord.js');
const http = require('http');

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers]
});

const CFG = {
  token:    process.env.DISCORD_BOT_TOKEN,
  clientId: process.env.DISCORD_CLIENT_ID,
  guildId:  process.env.DISCORD_GUILD_ID,
  port:     process.env.BOT_API_PORT || 3001,
  channels: {
    announcements: process.env.CH_ANNOUNCEMENTS || '',
    promotions:    process.env.CH_PROMOTIONS    || '',
    strikes:       process.env.CH_STRIKES       || '',
    duty_log:      process.env.CH_DUTY_LOG      || '',
  },
  roles: {
    leadership: (process.env.LEADERSHIP_ROLE_IDS || '').split(',').filter(Boolean),
    sergeant:   (process.env.SERGEANT_ROLE_IDS   || '').split(',').filter(Boolean),
  },
  colors: { gold:0xf1c40f, blue:0x1e3a8a, blue_b:0x3b82f6, red:0xf43f5e, amber:0xf59e0b }
};

const commands = [
  new SlashCommandBuilder()
    .setName('kdo-je-ve-sluzbe')
    .setDescription('Zobrazí kdo je aktuálně ve službě (ze webu)'),
  new SlashCommandBuilder()
    .setName('announce')
    .setDescription('Odeslat oznámení do #announcements [Velení]')
    .addStringOption(o => o.setName('zprava').setDescription('Text oznámení').setRequired(true))
    .addStringOption(o => o.setName('typ').setDescription('Typ')
      .addChoices(
        { name: '📋 Obecné',   value: 'general' },
        { name: 'ℹ Informace', value: 'info'    },
        { name: '⚠ Urgentní', value: 'urgent'  }
      ))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
  new SlashCommandBuilder().setName('ping').setDescription('Status SAHP bota'),
].map(c => c.toJSON());

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(CFG.token);
  try {
    await rest.put(Routes.applicationGuildCommands(CFG.clientId, CFG.guildId), { body: commands });
    console.log('[SAHP BOT] ✅ Commands zaregistrovány');
  } catch(e) { console.error('[SAHP BOT] Commands error:', e.message); }
}

function hasRole(member, ids) { return member.roles.cache.some(r => ids.includes(r.id)); }

async function sendCh(chId, embed) {
  if (!chId) return;
  try { const ch = await client.channels.fetch(chId); if (ch) await ch.send({ embeds: [embed] }); }
  catch(e) { console.warn('[SAHP BOT] Kanál error:', e.message); }
}

client.once(Events.ClientReady, async () => {
  console.log(`[SAHP BOT] ✅ Online jako ${client.user.tag}`);
  client.user.setActivity('SAHP IMS', { type: ActivityType.Watching });
  await registerCommands();
});

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;
  const { commandName, member, user } = interaction;

  if (commandName === 'ping') {
    return interaction.reply({ embeds: [new EmbedBuilder()
      .setColor(CFG.colors.blue)
      .setTitle('🚔 SAHP IMS Bot')
      .setDescription('Bot je online. Duty se spravuje na webu.')
      .addFields({ name: 'Latence', value: `${client.ws.ping}ms`, inline: true })
      .setTimestamp()], ephemeral: true });
  }

  if (commandName === 'announce') {
    if (!hasRole(member, [...CFG.roles.leadership, ...CFG.roles.sergeant])) {
      return interaction.reply({ content: '❌ Nemáš oprávnění.', ephemeral: true });
    }
    const zprava = interaction.options.getString('zprava');
    const typ    = interaction.options.getString('typ') || 'general';
    const clrs   = { general: CFG.colors.blue, info: CFG.colors.blue_b, urgent: CFG.colors.red };
    const icons  = { general: '📋', info: 'ℹ️', urgent: '⚠️' };
    const embed = new EmbedBuilder()
      .setColor(clrs[typ])
      .setTitle(`${icons[typ]} SAHP — Oznámení`)
      .setDescription(zprava)
      .setFooter({ text: `${member.nickname || user.username} • SAHP IMS` })
      .setTimestamp();
    await sendCh(CFG.channels.announcements, embed);
    return interaction.reply({ content: '✅ Oznámení odesláno!', ephemeral: true });
  }

  if (commandName === 'kdo-je-ve-sluzbe') {
    return interaction.reply({
      content: `🚔 Aktivní hlídky vidíš na webu SAHP IMS.\nDuty se spravuje výhradně přes web.`,
      ephemeral: true
    });
  }
});

// ═══ HTTP API ═══════════════════════════════════════════
const server = http.createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(200); return res.end(); }
  if (req.method !== 'POST')    { res.writeHead(405); return res.end('{}'); }

  let body = '';
  req.on('data', d => body += d);
  req.on('end', async () => {
    try {
      const data = JSON.parse(body);

      if (req.url === '/send-dm') {
        const u = await client.users.fetch(data.userId);
        await u.send({ embeds: [new EmbedBuilder()
          .setColor(CFG.colors.gold)
          .setTitle(`🚔 ${data.subject || 'Nová zpráva'}`)
          .setDescription(data.message)
          .setFooter({ text: "San Andreas Highway Patrol" })
          .setTimestamp()]});
        res.writeHead(200); res.end(JSON.stringify({ ok: true }));
      }

      else if (req.url === '/strike') {
        const { officerName, reason, issuedBy, strikeNum, discordId } = data;
        const embed = new EmbedBuilder()
          .setColor(CFG.colors.red)
          .setTitle(`⚠️ STRIKE #${strikeNum || '?'} — SAHP`)
          .addFields(
            { name: 'Trooper',    value: discordId ? `<@${discordId}>` : officerName, inline: true },
            { name: 'Udělil',     value: issuedBy,  inline: true },
            { name: 'Strike #',   value: `${strikeNum || '?'}`, inline: true },
            { name: 'Důvod',      value: reason, inline: false }
          ).setTimestamp();
        await sendCh(CFG.channels.strikes, embed);
        if (discordId) {
          try {
            const u = await client.users.fetch(discordId);
            await u.send({ embeds: [new EmbedBuilder()
              .setColor(CFG.colors.red)
              .setTitle('⚠️ Obdržel jsi disciplinární opatření — SAHP')
              .addFields(
                { name: 'Strike #', value: `${strikeNum}`, inline: true },
                { name: 'Udělil',   value: issuedBy, inline: true },
                { name: 'Důvod',    value: reason }
              ).setFooter({ text: 'V případě dotazů kontaktuj velení SAHP.' })]});
          } catch(e) {}
        }
        res.writeHead(200); res.end(JSON.stringify({ ok: true }));
      }

      else if (req.url === '/promotion') {
        const { officerName, fromRank, toRank, approvedBy, discordId } = data;
        const embed = new EmbedBuilder()
          .setColor(CFG.colors.gold)
          .setTitle('🎖️ POVÝŠENÍ — SAHP')
          .setDescription('Velení SAHP oznamuje povýšení příslušníka!')
          .addFields(
            { name: 'Trooper',         value: discordId ? `<@${discordId}>` : officerName, inline: true },
            { name: 'Předchozí',       value: fromRank,    inline: true },
            { name: 'Nová hodnost',    value: `**${toRank}**`, inline: true },
            { name: 'Schválil',        value: approvedBy,  inline: true }
          ).setTimestamp();
        await sendCh(CFG.channels.promotions,    embed);
        await sendCh(CFG.channels.announcements, embed);
        if (discordId) {
          try {
            const u = await client.users.fetch(discordId);
            await u.send({ embeds: [new EmbedBuilder()
              .setColor(CFG.colors.gold)
              .setTitle('🎖️ Gratulujeme k povýšení!')
              .setDescription(`Byl jsi povýšen na **${toRank}**!\n\nVelení SAHP ti gratuluje.`)
              .setFooter({ text: "San Andreas Highway Patrol" })]});
          } catch(e) {}
        }
        res.writeHead(200); res.end(JSON.stringify({ ok: true }));
      }

      else if (req.url === '/announce') {
        const { type, title, body: text, author } = data;
        const clrs = { general: CFG.colors.blue, info: CFG.colors.blue_b, urgent: CFG.colors.red };
        await sendCh(CFG.channels.announcements, new EmbedBuilder()
          .setColor(clrs[type] || CFG.colors.blue)
          .setTitle(`📋 ${title}`)
          .setDescription(text)
          .setFooter({ text: `${author} • SAHP IMS` })
          .setTimestamp());
        res.writeHead(200); res.end(JSON.stringify({ ok: true }));
      }

      else if (req.url === '/duty-start') {
        const { name, callsign, rank, unit, partners, discordId } = data;
        await sendCh(CFG.channels.duty_log, new EmbedBuilder()
          .setColor(0x22c55e)
          .setTitle(`🟢 Začátek služby — ${callsign}`)
          .addFields(
            { name: 'Trooper',  value: discordId ? `<@${discordId}>` : name, inline: true },
            { name: 'Hodnost',  value: rank,      inline: true },
            { name: 'Callsign', value: `\`${callsign}\``, inline: true },
            { name: 'Jednotka', value: `\`${unit}\``,     inline: true },
            { name: 'Partneři', value: partners?.join(', ') || '—', inline: true }
          ).setFooter({ text: `SAHP IMS • ${new Date().toLocaleTimeString('cs-CZ')}` })
          .setTimestamp());
        res.writeHead(200); res.end(JSON.stringify({ ok: true }));
      }

      else if (req.url === '/duty-end') {
        const { name, callsign, duration, arrests, fines, discordId } = data;
        await sendCh(CFG.channels.duty_log, new EmbedBuilder()
          .setColor(CFG.colors.red)
          .setTitle(`🔴 Konec služby — ${callsign}`)
          .addFields(
            { name: 'Trooper',  value: discordId ? `<@${discordId}>` : name, inline: true },
            { name: 'Callsign', value: `\`${callsign}\``, inline: true },
            { name: 'Délka',    value: duration,           inline: true },
            { name: 'Zatčení',  value: `${arrests || 0}`,  inline: true },
            { name: 'Pokuty',   value: `$${(fines||0).toLocaleString()}`, inline: true }
          ).setFooter({ text: `SAHP IMS • ${new Date().toLocaleTimeString('cs-CZ')}` })
          .setTimestamp());
        res.writeHead(200); res.end(JSON.stringify({ ok: true }));
      }

      else { res.writeHead(404); res.end('{}'); }
    } catch(e) {
      console.error('[SAHP BOT API]', e.message);
      res.writeHead(500); res.end(JSON.stringify({ error: e.message }));
    }
  });
});

server.listen(CFG.port, () => console.log(`[SAHP BOT] API port ${CFG.port}`));
client.login(CFG.token);
