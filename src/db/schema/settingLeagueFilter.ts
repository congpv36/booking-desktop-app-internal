const settingLeagueFilterSchema = `
          id TEXT PRIMARY KEY NOT NULL,
          filterType TEXT,
          blockMajorLeague INTEGER,
          allowMajorLeague INTEGER,
          
          blockBetDefault INTEGER DEFAULT 0,
          blockBetBooking INTEGER DEFAULT 0,
          blockBet15Min INTEGER DEFAULT 0,

          allowBetDefault INTEGER DEFAULT 0,
          allowBetBooking INTEGER DEFAULT 0,
          allowBet15Min INTEGER DEFAULT 0
          `

export default settingLeagueFilterSchema
