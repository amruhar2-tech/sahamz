import type { DataStatusData } from '../pages/DataStatus.js'

/**
 * `GET /api/data-status` as production served it on 2026-09-11, captured from the running
 * API. It carries what the page exists to show: GOOGL's FAILED reconciliation beside an OK
 * status, six blocking flags (AMZN 1, META 1, WDC 4), six ingestion runs that never
 * finished, and AAPL's one missing day. Regenerate it from the API; do not tidy it.
 */
export const DATA_STATUS: DataStatusData = {
  "ingestion": {
    "unfinishedRuns": 6,
    "lastCompleted": {
      "id": 12,
      "mode": "full",
      "status": "COMPLETED",
      "datasetVersion": "rederive-2026-09-08",
      "startedAt": "2026-09-08T18:33:08Z",
      "finishedAt": "2026-09-08T18:33:33Z"
    },
    "lastRun": {
      "id": 12,
      "mode": "full",
      "status": "COMPLETED",
      "datasetVersion": "rederive-2026-09-08",
      "startedAt": "2026-09-08T18:33:08Z",
      "finishedAt": "2026-09-08T18:33:33Z"
    }
  },
  "calendar": {
    "tradingDays": 11712,
    "first": "1980-03-17",
    "last": "2026-09-04"
  },
  "quarantinedRows": 0,
  "tickers": [
    {
      "ticker": "AAPL",
      "status": "OK",
      "barCount": 11523,
      "missing": [
        "1983-09-23"
      ],
      "openFlags": {
        "blocking": 0,
        "warning": 8,
        "info": 28
      },
      "blocking": [],
      "firstBar": "1980-12-12",
      "lastBar": "2026-09-04",
      "stale": true,
      "expectedInRange": 11524,
      "coverageRatio": 0.9999132245748004,
      "reconciliation": {
        "status": "PASSED",
        "runAt": "2026-09-08T18:38:30Z",
        "referenceProvider": "yahoo",
        "sampleSize": 700,
        "closeDivergences": 0,
        "volumeDivergences": 5,
        "maxDivergencePct": 0.047249357528302775,
        "maxDivergenceDate": "2025-12-08"
      }
    },
    {
      "ticker": "AMD",
      "status": "OK",
      "barCount": 10952,
      "missing": [],
      "openFlags": {
        "blocking": 0,
        "warning": 20,
        "info": 13
      },
      "blocking": [],
      "firstBar": "1983-03-21",
      "lastBar": "2026-09-04",
      "stale": true,
      "expectedInRange": 10952,
      "coverageRatio": 1,
      "reconciliation": {
        "status": "PASSED",
        "runAt": "2026-09-08T18:38:31Z",
        "referenceProvider": "yahoo",
        "sampleSize": 700,
        "closeDivergences": 3,
        "volumeDivergences": 9,
        "maxDivergencePct": 1,
        "maxDivergenceDate": "1987-09-02"
      }
    },
    {
      "ticker": "AMZN",
      "status": "OK",
      "barCount": 7373,
      "missing": [],
      "openFlags": {
        "blocking": 1,
        "warning": 16,
        "info": 1
      },
      "blocking": [
        {
          "date": "2001-09-21",
          "rule": "reconciliation_divergence"
        }
      ],
      "firstBar": "1997-05-15",
      "lastBar": "2026-09-04",
      "stale": true,
      "expectedInRange": 7373,
      "coverageRatio": 1,
      "reconciliation": {
        "status": "PASSED",
        "runAt": "2026-09-08T18:38:32Z",
        "referenceProvider": "yahoo",
        "sampleSize": 700,
        "closeDivergences": 2,
        "volumeDivergences": 7,
        "maxDivergencePct": 0.11079137833812817,
        "maxDivergenceDate": "2001-09-21"
      }
    },
    {
      "ticker": "AVGO",
      "status": "OK",
      "barCount": 4297,
      "missing": [],
      "openFlags": {
        "blocking": 0,
        "warning": 2,
        "info": 2
      },
      "blocking": [],
      "firstBar": "2009-08-06",
      "lastBar": "2026-09-04",
      "stale": true,
      "expectedInRange": 4297,
      "coverageRatio": 1,
      "reconciliation": {
        "status": "PASSED",
        "runAt": "2026-09-08T18:38:33Z",
        "referenceProvider": "yahoo",
        "sampleSize": 700,
        "closeDivergences": 0,
        "volumeDivergences": 10,
        "maxDivergencePct": 0.07451659513814923,
        "maxDivergenceDate": "2026-01-27"
      }
    },
    {
      "ticker": "GOOGL",
      "status": "OK",
      "barCount": 5547,
      "missing": [],
      "openFlags": {
        "blocking": 0,
        "warning": 0,
        "info": 1
      },
      "blocking": [],
      "firstBar": "2004-08-19",
      "lastBar": "2026-09-04",
      "stale": true,
      "expectedInRange": 5547,
      "coverageRatio": 1,
      "reconciliation": {
        "status": "FAILED",
        "runAt": "2026-09-08T18:38:35Z",
        "referenceProvider": "yahoo",
        "sampleSize": 700,
        "closeDivergences": 110,
        "volumeDivergences": 115,
        "maxDivergencePct": 0.9938261492578928,
        "maxDivergenceDate": "2006-12-04"
      }
    },
    {
      "ticker": "INTC",
      "status": "OK",
      "barCount": 11713,
      "missing": [],
      "openFlags": {
        "blocking": 0,
        "warning": 7,
        "info": 3
      },
      "blocking": [],
      "firstBar": "1980-03-17",
      "lastBar": "2026-09-04",
      "stale": true,
      "expectedInRange": 11712,
      "coverageRatio": 1,
      "reconciliation": {
        "status": "PASSED",
        "runAt": "2026-09-08T18:38:36Z",
        "referenceProvider": "yahoo",
        "sampleSize": 700,
        "closeDivergences": 1,
        "volumeDivergences": 8,
        "maxDivergencePct": 0.09381046561184807,
        "maxDivergenceDate": "2019-10-14"
      }
    },
    {
      "ticker": "META",
      "status": "OK",
      "barCount": 3595,
      "missing": [],
      "openFlags": {
        "blocking": 1,
        "warning": 5,
        "info": 0
      },
      "blocking": [
        {
          "date": "2016-06-02",
          "rule": "reconciliation_divergence"
        }
      ],
      "firstBar": "2012-05-18",
      "lastBar": "2026-09-04",
      "stale": true,
      "expectedInRange": 3595,
      "coverageRatio": 1,
      "reconciliation": {
        "status": "PASSED",
        "runAt": "2026-09-08T18:38:37Z",
        "referenceProvider": "yahoo",
        "sampleSize": 700,
        "closeDivergences": 0,
        "volumeDivergences": 12,
        "maxDivergencePct": 0.135298034396151,
        "maxDivergenceDate": "2016-06-02"
      }
    },
    {
      "ticker": "MSFT",
      "status": "OK",
      "barCount": 10199,
      "missing": [],
      "openFlags": {
        "blocking": 0,
        "warning": 0,
        "info": 0
      },
      "blocking": [],
      "firstBar": "1986-03-13",
      "lastBar": "2026-09-04",
      "stale": true,
      "expectedInRange": 10199,
      "coverageRatio": 1,
      "reconciliation": {
        "status": "PASSED",
        "runAt": "2026-09-08T18:38:38Z",
        "referenceProvider": "yahoo",
        "sampleSize": 700,
        "closeDivergences": 0,
        "volumeDivergences": 8,
        "maxDivergencePct": 0.5000100993098805,
        "maxDivergenceDate": "1987-09-21"
      }
    },
    {
      "ticker": "NVDA",
      "status": "OK",
      "barCount": 6948,
      "missing": [],
      "openFlags": {
        "blocking": 0,
        "warning": 0,
        "info": 0
      },
      "blocking": [],
      "firstBar": "1999-01-22",
      "lastBar": "2026-09-04",
      "stale": true,
      "expectedInRange": 6948,
      "coverageRatio": 1,
      "reconciliation": {
        "status": "PASSED",
        "runAt": "2026-09-08T18:38:39Z",
        "referenceProvider": "yahoo",
        "sampleSize": 700,
        "closeDivergences": 0,
        "volumeDivergences": 7,
        "maxDivergencePct": 0.7559099397881315,
        "maxDivergenceDate": "2015-04-27"
      }
    },
    {
      "ticker": "PLTR",
      "status": "OK",
      "barCount": 1490,
      "missing": [],
      "openFlags": {
        "blocking": 0,
        "warning": 0,
        "info": 0
      },
      "blocking": [],
      "firstBar": "2020-09-30",
      "lastBar": "2026-09-04",
      "stale": true,
      "expectedInRange": 1490,
      "coverageRatio": 1,
      "reconciliation": {
        "status": "PASSED",
        "runAt": "2026-09-08T18:38:40Z",
        "referenceProvider": "yahoo",
        "sampleSize": 700,
        "closeDivergences": 0,
        "volumeDivergences": 3,
        "maxDivergencePct": 0.10289254641780889,
        "maxDivergenceDate": "2023-12-27"
      }
    },
    {
      "ticker": "TSLA",
      "status": "OK",
      "barCount": 4072,
      "missing": [],
      "openFlags": {
        "blocking": 0,
        "warning": 0,
        "info": 0
      },
      "blocking": [],
      "firstBar": "2010-06-29",
      "lastBar": "2026-09-04",
      "stale": true,
      "expectedInRange": 4072,
      "coverageRatio": 1,
      "reconciliation": {
        "status": "PASSED",
        "runAt": "2026-09-08T18:38:41Z",
        "referenceProvider": "yahoo",
        "sampleSize": 700,
        "closeDivergences": 0,
        "volumeDivergences": 3,
        "maxDivergencePct": 0.11978775899290661,
        "maxDivergenceDate": "2017-05-03"
      }
    },
    {
      "ticker": "WDC",
      "status": "OK",
      "barCount": 9995,
      "missing": [],
      "openFlags": {
        "blocking": 4,
        "warning": 0,
        "info": 0
      },
      "blocking": [
        {
          "date": "1996-05-01",
          "rule": "reconciliation_divergence"
        },
        {
          "date": "1996-06-27",
          "rule": "reconciliation_divergence"
        },
        {
          "date": "1996-07-31",
          "rule": "reconciliation_divergence"
        },
        {
          "date": "1996-10-25",
          "rule": "reconciliation_divergence"
        }
      ],
      "firstBar": "1987-01-02",
      "lastBar": "2026-09-04",
      "stale": true,
      "expectedInRange": 9995,
      "coverageRatio": 1,
      "reconciliation": {
        "status": "PASSED",
        "runAt": "2026-09-08T18:38:42Z",
        "referenceProvider": "yahoo",
        "sampleSize": 700,
        "closeDivergences": 8,
        "volumeDivergences": 8,
        "maxDivergencePct": 0.07512950174740485,
        "maxDivergenceDate": "1996-10-25"
      }
    }
  ]
}

export const DATA_STATUS_META = {
  "datasetVersion": "rederive-2026-09-08",
  "modelVersion": "model-v1",
  "featureVersion": "features-v1",
  "computedAt": "2026-09-11T08:13:04.935Z",
  "dataAsOf": "2026-09-04",
  "stale": true
}
