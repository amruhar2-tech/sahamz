import type { PerformanceData } from '../pages/Performance.js'

/**
 * `GET /api/performance` as production served it on 2026-09-11: backtest run 2,
 * `model-v1` / `features-v1`, 421,659 scored predictions. Captured from the running API,
 * not written by hand.
 *
 * Real values rather than tidy ones for the same reason `fold.test.ts` gives: the layout
 * depends on how long the rendered strings are, and the tests assert that EVERY partition
 * renders, including PLTR's 333 predictions and the one era with no edge interval. A
 * hand-made fixture would have to remember to include both.
 */
export const PERFORMANCE: PerformanceData = {
  "finding": {
    "brierSkillScore": -0.05088821056382575,
    "verdict": "no_skill",
    "cells": {
      "positive": 2,
      "of": 36
    },
    "tickers": {
      "positive": 0,
      "of": 12
    },
    "eras": {
      "positive": 0,
      "of": 15
    },
    "decisions": [
      "ADR-016",
      "ADR-017",
      "ADR-018"
    ]
  },
  "runId": 2,
  "modelVersion": "model-v1",
  "featureVersion": "features-v1",
  "overall": {
    "n": 421659,
    "brier": 0.19866551905244093,
    "ece": 0.0294723879989096,
    "meanEdge": -0.003023518489733762,
    "brierSkillScore": -0.05088821056382575,
    "verdict": "no_skill",
    "edgeCi": {
      "low": -0.006732657514825934,
      "high": 0.0008015057975128641,
      "uncertainty": "lower_bound"
    },
    "baselines": {
      "brier": {
        "baseRate": 0.18904533998516576,
        "alwaysReached": 0.6424836182792256,
        "random": 0.3329109347491012
      },
      "buyHoldReturn": 0.028983917254863927
    }
  },
  "calibration": {
    "basis": "conditional",
    "bins": [
      {
        "bin": 0,
        "pred": 0.05538041181653078,
        "obs": 0.07186174933438517,
        "n": 40564
      },
      {
        "bin": 1,
        "pred": 0.15164263053032032,
        "obs": 0.15625214820925276,
        "n": 58188
      },
      {
        "bin": 2,
        "pred": 0.2502999140723553,
        "obs": 0.24391640423704553,
        "n": 66367
      },
      {
        "bin": 3,
        "pred": 0.34964689686322503,
        "obs": 0.3388449774385997,
        "n": 66042
      },
      {
        "bin": 4,
        "pred": 0.4493399781456087,
        "obs": 0.42591762218948176,
        "n": 62444
      },
      {
        "bin": 5,
        "pred": 0.5481766170597236,
        "obs": 0.504875002330307,
        "n": 53641
      },
      {
        "bin": 6,
        "pred": 0.6465508896271135,
        "obs": 0.5737692228300134,
        "n": 38756
      },
      {
        "bin": 7,
        "pred": 0.7449949849944305,
        "obs": 0.6480488336603445,
        "n": 22935
      },
      {
        "bin": 8,
        "pred": 0.8414067549682764,
        "obs": 0.722259974759732,
        "n": 10301
      },
      {
        "bin": 9,
        "pred": 0.9317020026378475,
        "obs": 0.8091697645600991,
        "n": 2421
      }
    ]
  },
  "byTicker": [
    {
      "n": 64980,
      "brier": 0.2005027803872861,
      "ece": 0.02842108401170655,
      "meanEdge": -0.01190118383202785,
      "key": "AAPL",
      "brierSkillScore": -0.05108246619571655,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.015764596172650008,
        "high": -0.008048085088627217,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.19075837228356118,
          "alwaysReached": 0.6404586026469683,
          "random": 0.33189597370149604
        },
        "buyHoldReturn": 0.029991150983449063
      }
    },
    {
      "n": 59652,
      "brier": 0.2247239821168557,
      "ece": 0.039072661485151365,
      "meanEdge": -0.0015212865950511303,
      "key": "AMD",
      "brierSkillScore": -0.054558708344234486,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.004882856412915856,
        "high": 0.0018730714429659992,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.21309764960330702,
          "alwaysReached": 0.5505263863743043,
          "random": 0.33318900038012816
        },
        "buyHoldReturn": 0.033949101359571285
      }
    },
    {
      "n": 34812,
      "brier": 0.1879545244075165,
      "ece": 0.06353949578772454,
      "meanEdge": -0.00937234456446306,
      "key": "AMZN",
      "brierSkillScore": -0.01851879904450393,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.016594726709078408,
        "high": -0.001672846581236675,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.1845371185920584,
          "alwaysReached": 0.6740779041709756,
          "random": 0.33246480576826043
        },
        "buyHoldReturn": 0.02657498355680153
      }
    },
    {
      "n": 12492,
      "brier": 0.17761598482866098,
      "ece": 0.03291884600973064,
      "meanEdge": 0.011263674548531048,
      "key": "AVGO",
      "brierSkillScore": -0.07432662344196395,
      "verdict": "no_skill",
      "edgeCi": {
        "low": 0.002133034295495615,
        "high": 0.02133766281488358,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.16532773269604814,
          "alwaysReached": 0.6959654178674352,
          "random": 0.3340555316032484
        },
        "buyHoldReturn": 0.036082965156747866
      }
    },
    {
      "n": 22617,
      "brier": 0.15766405618670537,
      "ece": 0.01889143199734268,
      "meanEdge": -0.002387646770718564,
      "key": "GOOGL",
      "brierSkillScore": -0.051367033310417254,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.01080788616183741,
        "high": 0.006795056661304902,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.14996100428436668,
          "alwaysReached": 0.7353760445682451,
          "random": 0.33106043835652116
        },
        "buyHoldReturn": 0.021771546256388146
      }
    },
    {
      "n": 67653,
      "brier": 0.19765199624977875,
      "ece": 0.04421443074425104,
      "meanEdge": 0.0039376557109723825,
      "key": "INTC",
      "brierSkillScore": -0.044413857492874076,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.0007485512165417968,
        "high": 0.008846928337249985,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.18924681516984496,
          "alwaysReached": 0.6551815883996275,
          "random": 0.33331161292691996
        },
        "buyHoldReturn": 0.023292793513645955
      }
    },
    {
      "n": 8073,
      "brier": 0.17282408287961812,
      "ece": 0.05237439662015673,
      "meanEdge": 0.010050070058907972,
      "key": "META",
      "brierSkillScore": -0.06434980948523017,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.003236341777542229,
        "high": 0.023776828044185173,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.16237526548081405,
          "alwaysReached": 0.7263718568066394,
          "random": 0.3352975736599612
        },
        "buyHoldReturn": 0.006525238172922129
      }
    },
    {
      "n": 57123,
      "brier": 0.1691117265796132,
      "ece": 0.051840645635050475,
      "meanEdge": 0.006220630823332771,
      "key": "MSFT",
      "brierSkillScore": -0.04555761932865621,
      "verdict": "no_skill",
      "edgeCi": {
        "low": 0.002276882280316227,
        "high": 0.010280777050552293,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.16174309617503282,
          "alwaysReached": 0.7243667174343085,
          "random": 0.3338065020988289
        },
        "buyHoldReturn": 0.019869731599760333
      }
    },
    {
      "n": 32031,
      "brier": 0.2140781842972625,
      "ece": 0.03550267440624681,
      "meanEdge": -0.00983237628887424,
      "key": "NVDA",
      "brierSkillScore": -0.08469849810124042,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.01915981331707074,
        "high": -5.418399890345336e-05,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.19736192561527957,
          "alwaysReached": 0.6130311260965939,
          "random": 0.33045005358769053
        },
        "buyHoldReturn": 0.050950725874049314
      }
    },
    {
      "n": 333,
      "brier": 0.2048936753656298,
      "ece": 0.06106606028545436,
      "meanEdge": 0.013286452512364348,
      "key": "PLTR",
      "brierSkillScore": -0.07096742080129737,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.0007298013161168516,
        "high": 0.02752533773777015,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.19131644099157416,
          "alwaysReached": 0.6606606606606606,
          "random": 0.3275972338310537
        },
        "buyHoldReturn": 0.017641090409284854
      }
    },
    {
      "n": 10035,
      "brier": 0.22076253439931773,
      "ece": 0.05162961834852725,
      "meanEdge": -0.003265299579241506,
      "key": "TSLA",
      "brierSkillScore": -0.06663297992172801,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.009848215091133063,
        "high": 0.0042572063653046706,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.20697141243046674,
          "alwaysReached": 0.6057797708021924,
          "random": 0.3343935350492206
        },
        "buyHoldReturn": 0.027448598388655387
      }
    },
    {
      "n": 51858,
      "brier": 0.22059489902815374,
      "ece": 0.03179067947417811,
      "meanEdge": -0.010236168390210137,
      "key": "WDC",
      "brierSkillScore": -0.04865379012122473,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.01531590709728991,
        "high": -0.005009526998173759,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.21036008366751138,
          "alwaysReached": 0.5815496162597863,
          "random": 0.33438708682318913
        },
        "buyHoldReturn": 0.03282503830912439
      }
    }
  ],
  "byEra": [
    {
      "n": 378,
      "brier": 0.18914608840044117,
      "ece": 0.06429625249023327,
      "meanEdge": 0.015794501508213567,
      "key": "1983-1985",
      "brierSkillScore": -0.032701081526986586,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.0011445653923369999,
        "high": 0.0335632071616844,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.18315666729114236,
          "alwaysReached": 0.7116402116402116,
          "random": 0.3118577581392509
        },
        "buyHoldReturn": 0.006018311305676118
      }
    },
    {
      "n": 3816,
      "brier": 0.19946886670216044,
      "ece": 0.05217270717088383,
      "meanEdge": 0.01410812693251472,
      "key": "1986-1988",
      "brierSkillScore": -0.08618651165969426,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.0003934159755013048,
        "high": 0.028831033783712306,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.18364145067256615,
          "alwaysReached": 0.6957547169811321,
          "random": 0.3323234298354241
        },
        "buyHoldReturn": 0.0044596247896002686
      }
    },
    {
      "n": 8829,
      "brier": 0.20240186118751918,
      "ece": 0.036076935240369194,
      "meanEdge": 0.0016907593955798855,
      "key": "1989-1991",
      "brierSkillScore": -0.05863983694550545,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.005717287585584271,
        "high": 0.01014724100745549,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.19119048246994888,
          "alwaysReached": 0.6647411937931815,
          "random": 0.33087556420932823
        },
        "buyHoldReturn": 0.01491033588282665
      }
    },
    {
      "n": 15786,
      "brier": 0.20063577272128072,
      "ece": 0.043848059095238964,
      "meanEdge": 0.003115601828940514,
      "key": "1992-1994",
      "brierSkillScore": -0.06801561222601715,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.0018224971660215287,
        "high": 0.007584180151431938,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.18785846426261932,
          "alwaysReached": 0.6635626504497656,
          "random": 0.33207304439956226
        },
        "buyHoldReturn": 0.01567492009286357
      }
    },
    {
      "n": 22302,
      "brier": 0.21309680811515816,
      "ece": 0.04156916871993591,
      "meanEdge": 0.00517677008386098,
      "key": "1995-1997",
      "brierSkillScore": -0.09305988551538791,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.0013886350604086447,
        "high": 0.011751556177526086,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.194954376186517,
          "alwaysReached": 0.6142050040355125,
          "random": 0.33135308691451854
        },
        "buyHoldReturn": 0.022082684435869145
      }
    },
    {
      "n": 22608,
      "brier": 0.22681652244407646,
      "ece": 0.06483163624312015,
      "meanEdge": 0.0095373794862205,
      "key": "1998-2000",
      "brierSkillScore": -0.06464039375776687,
      "verdict": "no_skill",
      "edgeCi": {
        "low": 0.005072539726657916,
        "high": 0.01463865478875646,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.21304519702047212,
          "alwaysReached": 0.5368895966029724,
          "random": 0.33292457783453444
        },
        "buyHoldReturn": 0.03970656367415941
      }
    },
    {
      "n": 25344,
      "brier": 0.22275466430916016,
      "ece": 0.04853546203374987,
      "meanEdge": 0.010213748875666393,
      "key": "2001-2003",
      "brierSkillScore": -0.05235475172829007,
      "verdict": "no_skill",
      "edgeCi": {
        "low": 0.000139933463515199,
        "high": 0.021175587471651755,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.21167259799352692,
          "alwaysReached": 0.5645517676767676,
          "random": 0.3313155157084763
        },
        "buyHoldReturn": 0.025859736782542903
      }
    },
    {
      "n": 29916,
      "brier": 0.205514929554832,
      "ece": 0.0704276645469799,
      "meanEdge": -0.01627848040692686,
      "key": "2004-2006",
      "brierSkillScore": -0.0712897660506262,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.020184671448727542,
        "high": -0.012005552439040687,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.19183878728952586,
          "alwaysReached": 0.6730846369835539,
          "random": 0.3356635497142518
        },
        "buyHoldReturn": 0.026204220096012705
      }
    },
    {
      "n": 32571,
      "brier": 0.21439834940285996,
      "ece": 0.039457856989387946,
      "meanEdge": 0.004415732798138395,
      "key": "2007-2009",
      "brierSkillScore": -0.06949545800020296,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.010357998010372073,
        "high": 0.021122728432585516,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.2004668161973805,
          "alwaysReached": 0.606981670811458,
          "random": 0.33177911919997183
        },
        "buyHoldReturn": 0.021304022155598096
      }
    },
    {
      "n": 37827,
      "brier": 0.19159322963505235,
      "ece": 0.06443630463946186,
      "meanEdge": -0.011764939560162984,
      "key": "2010-2012",
      "brierSkillScore": -0.01141361395202467,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.018242775702058223,
        "high": -0.004761332014444127,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.18943113578075724,
          "alwaysReached": 0.6699711846035901,
          "random": 0.3341927341747511
        },
        "buyHoldReturn": 0.009047566870840738
      }
    },
    {
      "n": 41256,
      "brier": 0.17915071963887266,
      "ece": 0.07741214831832495,
      "meanEdge": -0.02105310558402998,
      "key": "2013-2015",
      "brierSkillScore": -0.009853852095399906,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.026201476581718224,
        "high": -0.01635708357710053,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.17740262045556712,
          "alwaysReached": 0.707557688578631,
          "random": 0.33235693394224847
        },
        "buyHoldReturn": 0.021359155045598748
      }
    },
    {
      "n": 48240,
      "brier": 0.17771247247031297,
      "ece": 0.03981779572847593,
      "meanEdge": -0.015527022712332543,
      "key": "2016-2018",
      "brierSkillScore": -0.03899311008353101,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.02376920651536779,
        "high": -0.0037378894391713355,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.17104297492023365,
          "alwaysReached": 0.6875,
          "random": 0.33143437505706824
        },
        "buyHoldReturn": 0.037233032751966655
      }
    },
    {
      "n": 50598,
      "brier": 0.18471404752167556,
      "ece": 0.01422121041254294,
      "meanEdge": -0.007745761933913208,
      "key": "2019-2021",
      "brierSkillScore": -0.06410839692945935,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.015339482280723486,
        "high": 0.0009839967428611285,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.17358574375944935,
          "alwaysReached": 0.6529902367682517,
          "random": 0.3335778459537182
        },
        "buyHoldReturn": 0.04142314222018408
      }
    },
    {
      "n": 52416,
      "brier": 0.2022039336298932,
      "ece": 0.031293967462785156,
      "meanEdge": 0.010711910169456268,
      "key": "2022-2024",
      "brierSkillScore": -0.05256811443534848,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.0044457263396700565,
        "high": 0.027594712386215078,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.19210531922522253,
          "alwaysReached": 0.6254960317460317,
          "random": 0.3319410815577193
        },
        "buyHoldReturn": 0.023298421446876688
      }
    },
    {
      "n": 29772,
      "brier": 0.20720204497927425,
      "ece": 0.039417917749304913,
      "meanEdge": 0.008312765646017618,
      "key": "2025-2027",
      "brierSkillScore": -0.044944125883215724,
      "verdict": "no_skill",
      "baselines": {
        "brier": {
          "baseRate": 0.1982900710639828,
          "alwaysReached": 0.6068117694478034,
          "random": 0.33562055257079887
        },
        "buyHoldReturn": 0.06593012924134647
      }
    }
  ],
  "cells": [
    {
      "n": 13657,
      "brier": 0.054676756482266824,
      "ece": 0.020431490066221206,
      "meanEdge": 0.0053255602575925055,
      "horizon": 7,
      "target": -0.1,
      "metric": "end_above",
      "brierSkillScore": -0.02524388178651682,
      "verdict": "no_skill",
      "edgeCi": {
        "low": 0.004082649049431897,
        "high": 0.006565934627527866,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.053330487948868334,
          "alwaysReached": 0.9428864318664422,
          "random": 0.33052551856182294
        },
        "buyHoldReturn": 0.008675041619913995
      }
    },
    {
      "n": 13657,
      "brier": 0.14498181005537,
      "ece": 0.05467952705510658,
      "meanEdge": 0.017193298527502614,
      "horizon": 7,
      "target": -0.05,
      "metric": "end_above",
      "brierSkillScore": -0.04381465054163414,
      "verdict": "no_skill",
      "edgeCi": {
        "low": 0.015469474071574073,
        "high": 0.018950877444833848,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.13889612488207473,
          "alwaysReached": 0.8303434136340339,
          "random": 0.32975607072322044
        },
        "buyHoldReturn": 0.008675041619913995
      }
    },
    {
      "n": 13657,
      "brier": 0.2616548458803836,
      "ece": 0.08833499664219281,
      "meanEdge": -0.0037359640536466037,
      "horizon": 7,
      "target": 0,
      "metric": "end_above",
      "brierSkillScore": -0.05269357648403572,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.006827967021510565,
        "high": -0.000689212683666657,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.24855746413339272,
          "alwaysReached": 0.45112396573185914,
          "random": 0.33757245722015844
        },
        "buyHoldReturn": 0.008675041619913995
      }
    },
    {
      "n": 13657,
      "brier": 0.17769551413944326,
      "ece": 0.054702273590561776,
      "meanEdge": 0.014929437097008494,
      "horizon": 7,
      "target": 0.05,
      "metric": "end_above",
      "brierSkillScore": -0.028694715021046813,
      "verdict": "no_skill",
      "edgeCi": {
        "low": 0.011879502105991056,
        "high": 0.017909356837572412,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.17273882284483952,
          "alwaysReached": 0.7740352932562056,
          "random": 0.3339280343116232
        },
        "buyHoldReturn": 0.008675041619913995
      }
    },
    {
      "n": 13657,
      "brier": 0.07708609234170966,
      "ece": 0.02694482568598768,
      "meanEdge": 0.007915693542205032,
      "horizon": 7,
      "target": 0.1,
      "metric": "end_above",
      "brierSkillScore": -0.02051103942309096,
      "verdict": "no_skill",
      "edgeCi": {
        "low": 0.005911979762779089,
        "high": 0.009981814941812694,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.07553675498237382,
          "alwaysReached": 0.9163798784506114,
          "random": 0.3315788819272676
        },
        "buyHoldReturn": 0.008675041619913995
      }
    },
    {
      "n": 13657,
      "brier": 0.10427727841920693,
      "ece": 0.0327537536047861,
      "meanEdge": 0.00011608620683160513,
      "horizon": 7,
      "target": -0.1,
      "metric": "touch",
      "brierSkillScore": 0.003388067757083335,
      "verdict": "positive_skill",
      "edgeCi": {
        "low": -0.001841831835167041,
        "high": 0.0020956333897863156,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.10463177797252193,
          "alwaysReached": 0.8785238339313173,
          "random": 0.332429145812898
        },
        "buyHoldReturn": 0.008675041619913995
      }
    },
    {
      "n": 13657,
      "brier": 0.22192887888402277,
      "ece": 0.05279432690832806,
      "meanEdge": -0.007628429703714426,
      "horizon": 7,
      "target": -0.05,
      "metric": "touch",
      "brierSkillScore": -0.004885874639479981,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.010339635483533623,
        "high": -0.004934403323499104,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.2208498342795828,
          "alwaysReached": 0.6493373361646042,
          "random": 0.3325674197585337
        },
        "buyHoldReturn": 0.008675041619913995
      }
    },
    {
      "n": 13657,
      "brier": 0.2326671825358113,
      "ece": 0.042949480257973814,
      "meanEdge": -0.013946433838713954,
      "horizon": 7,
      "target": 0.05,
      "metric": "touch",
      "brierSkillScore": -0.0016425488929667775,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.018506873963376434,
        "high": -0.009365337867610566,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.23228564201167295,
          "alwaysReached": 0.602255253716043,
          "random": 0.3362569247691808
        },
        "buyHoldReturn": 0.008675041619913995
      }
    },
    {
      "n": 13657,
      "brier": 0.12404873707987188,
      "ece": 0.03641813693081592,
      "meanEdge": -0.0009909295867707932,
      "horizon": 7,
      "target": 0.1,
      "metric": "touch",
      "brierSkillScore": 0.014170959864181376,
      "verdict": "positive_skill",
      "edgeCi": {
        "low": -0.004186153294240117,
        "high": 0.002249455374786442,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.1258318958252453,
          "alwaysReached": 0.8477703741670938,
          "random": 0.33135461255458953
        },
        "buyHoldReturn": 0.008675041619913995
      }
    },
    {
      "n": 12704,
      "brier": 0.09728624159520524,
      "ece": 0.046248791612773996,
      "meanEdge": 0.01806464188189052,
      "horizon": 14,
      "target": -0.1,
      "metric": "end_above",
      "brierSkillScore": -0.05489584339680342,
      "verdict": "no_skill",
      "edgeCi": {
        "low": 0.016145077712265327,
        "high": 0.02002225833030878,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.09222355193090909,
          "alwaysReached": 0.8953872795969773,
          "random": 0.3319583240065543
        },
        "buyHoldReturn": 0.01548101642337574
      }
    },
    {
      "n": 12704,
      "brier": 0.1830834101534837,
      "ece": 0.07295648796995689,
      "meanEdge": 0.024877581320559405,
      "horizon": 14,
      "target": -0.05,
      "metric": "end_above",
      "brierSkillScore": -0.06393220887801987,
      "verdict": "no_skill",
      "edgeCi": {
        "low": 0.02210733777395116,
        "high": 0.02758267384353091,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.17208183813379999,
          "alwaysReached": 0.7762909319899244,
          "random": 0.33092318032070267
        },
        "buyHoldReturn": 0.01548101642337574
      }
    },
    {
      "n": 12704,
      "brier": 0.26164316972789753,
      "ece": 0.09505740143518857,
      "meanEdge": -0.009889531742578242,
      "horizon": 14,
      "target": 0,
      "metric": "end_above",
      "brierSkillScore": -0.06127912980450345,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.014121998580692513,
        "high": -0.005665355266678394,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.24653567791924297,
          "alwaysReached": 0.4362405541561713,
          "random": 0.3327561989029755
        },
        "buyHoldReturn": 0.01548101642337574
      }
    },
    {
      "n": 12704,
      "brier": 0.22668687678291313,
      "ece": 0.08129582164917737,
      "meanEdge": 0.013371510549667608,
      "horizon": 14,
      "target": 0.05,
      "metric": "end_above",
      "brierSkillScore": -0.05620707910528777,
      "verdict": "no_skill",
      "edgeCi": {
        "low": 0.008848085874608969,
        "high": 0.017881043746494,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.21462351584969436,
          "alwaysReached": 0.6838003778337531,
          "random": 0.33239615196029704
        },
        "buyHoldReturn": 0.01548101642337574
      }
    },
    {
      "n": 12704,
      "brier": 0.13555392562952814,
      "ece": 0.05167276439473908,
      "meanEdge": 0.013559707632957215,
      "horizon": 14,
      "target": 0.1,
      "metric": "end_above",
      "brierSkillScore": -0.03633882356134066,
      "verdict": "no_skill",
      "edgeCi": {
        "low": 0.010097645651748258,
        "high": 0.017042761393024766,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.13080077919275668,
          "alwaysReached": 0.842411838790932,
          "random": 0.3318177403504937
        },
        "buyHoldReturn": 0.01548101642337574
      }
    },
    {
      "n": 12704,
      "brier": 0.17208429898914632,
      "ece": 0.05858845794109805,
      "meanEdge": 0.006841460374259228,
      "horizon": 14,
      "target": -0.1,
      "metric": "touch",
      "brierSkillScore": -0.02928440695745871,
      "verdict": "no_skill",
      "edgeCi": {
        "low": 0.003974276959108611,
        "high": 0.009749316364357045,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.16718828909283062,
          "alwaysReached": 0.7795969773299748,
          "random": 0.33065977198386226
        },
        "buyHoldReturn": 0.01548101642337574
      }
    },
    {
      "n": 12704,
      "brier": 0.2485772411518705,
      "ece": 0.05325818709091454,
      "meanEdge": -0.015642386275543145,
      "horizon": 14,
      "target": -0.05,
      "metric": "touch",
      "brierSkillScore": -0.021420143239635703,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.01923414608067476,
        "high": -0.012087357559643245,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.24336434208499028,
          "alwaysReached": 0.5277078085642317,
          "random": 0.3314611269062616
        },
        "buyHoldReturn": 0.01548101642337574
      }
    },
    {
      "n": 12704,
      "brier": 0.24706455093149787,
      "ece": 0.054849085359272055,
      "meanEdge": -0.03139596258259978,
      "horizon": 14,
      "target": 0.05,
      "metric": "touch",
      "brierSkillScore": -0.020575960524014558,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.03742232662819623,
        "high": -0.0254339694729482,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.24208345139213608,
          "alwaysReached": 0.44308879093198994,
          "random": 0.3344761560662275
        },
        "buyHoldReturn": 0.01548101642337574
      }
    },
    {
      "n": 12704,
      "brier": 0.196136758893031,
      "ece": 0.05194042055630699,
      "meanEdge": -0.006325198811924208,
      "horizon": 14,
      "target": 0.1,
      "metric": "touch",
      "brierSkillScore": -0.006210822995461385,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.01166510817246055,
        "high": -0.0010600113474435778,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.19492610734312854,
          "alwaysReached": 0.7179628463476071,
          "random": 0.33479531654492173
        },
        "buyHoldReturn": 0.01548101642337574
      }
    },
    {
      "n": 11227,
      "brier": 0.14254118356260828,
      "ece": 0.0760434109639162,
      "meanEdge": 0.026854231342867102,
      "horizon": 30,
      "target": -0.1,
      "metric": "end_above",
      "brierSkillScore": -0.08412345980031688,
      "verdict": "no_skill",
      "edgeCi": {
        "low": 0.02349605435754031,
        "high": 0.03032411319022912,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.13148058209981245,
          "alwaysReached": 0.8409192126124522,
          "random": 0.3331751037957323
        },
        "buyHoldReturn": 0.03434102127614724
      }
    },
    {
      "n": 11227,
      "brier": 0.20900883965624695,
      "ece": 0.09702735866967833,
      "meanEdge": 0.03053620335659107,
      "horizon": 30,
      "target": -0.05,
      "metric": "end_above",
      "brierSkillScore": -0.08396228169672337,
      "verdict": "no_skill",
      "edgeCi": {
        "low": 0.02554087334300907,
        "high": 0.03555858613486045,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.19281929194905745,
          "alwaysReached": 0.7359045158991716,
          "random": 0.33163740423523314
        },
        "buyHoldReturn": 0.03434102127614724
      }
    },
    {
      "n": 11227,
      "brier": 0.26104593120666586,
      "ece": 0.10499572011061836,
      "meanEdge": -0.020096039390458575,
      "horizon": 30,
      "target": 0,
      "metric": "end_above",
      "brierSkillScore": -0.0730977611153758,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.026442356243998745,
        "high": -0.013760477488408612,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.2432638857948368,
          "alwaysReached": 0.41373474659303466,
          "random": 0.3368915430859902
        },
        "buyHoldReturn": 0.03434102127614724
      }
    },
    {
      "n": 11227,
      "brier": 0.26169829413512996,
      "ece": 0.11035591714457302,
      "meanEdge": -0.002587392853608399,
      "horizon": 30,
      "target": 0.05,
      "metric": "end_above",
      "brierSkillScore": -0.07217015757427236,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.00931031496973603,
        "high": 0.004121488452687509,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.24408279999809765,
          "alwaysReached": 0.5810991360114011,
          "random": 0.33514094869037203
        },
        "buyHoldReturn": 0.03434102127614724
      }
    },
    {
      "n": 11227,
      "brier": 0.20933655020917438,
      "ece": 0.07857248317938119,
      "meanEdge": 0.009964770925277137,
      "horizon": 30,
      "target": 0.1,
      "metric": "end_above",
      "brierSkillScore": -0.06623774225204926,
      "verdict": "no_skill",
      "edgeCi": {
        "low": 0.0039633442075182835,
        "high": 0.015956499315922655,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.1963319641706034,
          "alwaysReached": 0.7275318428787744,
          "random": 0.3335887098132565
        },
        "buyHoldReturn": 0.03434102127614724
      }
    },
    {
      "n": 11227,
      "brier": 0.2298164291769229,
      "ece": 0.07778966627590277,
      "meanEdge": 0.00215227419817612,
      "horizon": 30,
      "target": -0.1,
      "metric": "touch",
      "brierSkillScore": -0.046587051740437424,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.0025941544999515363,
        "high": 0.006945285772503232,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.21958653969084202,
          "alwaysReached": 0.6559187672575042,
          "random": 0.3346962617577554
        },
        "buyHoldReturn": 0.03434102127614724
      }
    },
    {
      "n": 11227,
      "brier": 0.24812496108241347,
      "ece": 0.06881811640807534,
      "meanEdge": -0.025880780844215485,
      "horizon": 30,
      "target": -0.05,
      "metric": "touch",
      "brierSkillScore": -0.03488991453961532,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.03114287669247852,
        "high": -0.020580048509868474,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.23975976342642702,
          "alwaysReached": 0.41658501825955285,
          "random": 0.33552496504082846
        },
        "buyHoldReturn": 0.03434102127614724
      }
    },
    {
      "n": 11227,
      "brier": 0.2121529246207361,
      "ece": 0.078229850879279,
      "meanEdge": -0.05025640345244305,
      "horizon": 30,
      "target": 0.05,
      "metric": "touch",
      "brierSkillScore": -0.04234404373539613,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.057469451572186483,
        "high": -0.04295769232041068,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.20353445284769345,
          "alwaysReached": 0.2860960185267658,
          "random": 0.33318431961631084
        },
        "buyHoldReturn": 0.03434102127614724
      }
    },
    {
      "n": 11227,
      "brier": 0.2511765458268127,
      "ece": 0.061216253374634905,
      "meanEdge": -0.02704490479980033,
      "horizon": 30,
      "target": 0.1,
      "metric": "touch",
      "brierSkillScore": -0.03432648053519083,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.03533078660014953,
        "high": -0.018685865812098298,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.24284067995324513,
          "alwaysReached": 0.5276565422641846,
          "random": 0.3331343227689214
        },
        "buyHoldReturn": 0.03434102127614724
      }
    },
    {
      "n": 9263,
      "brier": 0.17940976000640904,
      "ece": 0.1024295166282932,
      "meanEdge": 0.03790882247313622,
      "horizon": 60,
      "target": -0.1,
      "metric": "end_above",
      "brierSkillScore": -0.1230984693758983,
      "verdict": "no_skill",
      "edgeCi": {
        "low": 0.0300076091092091,
        "high": 0.04598824553988535,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.15974535171978854,
          "alwaysReached": 0.7981215588902083,
          "random": 0.33582537787596095
        },
        "buyHoldReturn": 0.07095249761357714
      }
    },
    {
      "n": 9263,
      "brier": 0.22806834750661983,
      "ece": 0.12028048717519817,
      "meanEdge": 0.03935113660794392,
      "horizon": 60,
      "target": -0.05,
      "metric": "end_above",
      "brierSkillScore": -0.12435509535062184,
      "verdict": "no_skill",
      "edgeCi": {
        "low": 0.029888684357125942,
        "high": 0.048765904099614024,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.20284369986823284,
          "alwaysReached": 0.7149951419626471,
          "random": 0.3357603044068981
        },
        "buyHoldReturn": 0.07095249761357714
      }
    },
    {
      "n": 9263,
      "brier": 0.2672090175128298,
      "ece": 0.13839367153153428,
      "meanEdge": -0.03051790632268307,
      "horizon": 60,
      "target": 0,
      "metric": "end_above",
      "brierSkillScore": -0.11861094476062894,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.04104158491342938,
        "high": -0.019818501335916654,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.2388757402780551,
          "alwaysReached": 0.39317715642880274,
          "random": 0.3304606411301567
        },
        "buyHoldReturn": 0.07095249761357714
      }
    },
    {
      "n": 9263,
      "brier": 0.2775066232527021,
      "ece": 0.13591939307395023,
      "meanEdge": -0.019345961230223068,
      "horizon": 60,
      "target": 0.05,
      "metric": "end_above",
      "brierSkillScore": -0.10569396105098772,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.029906048695363372,
        "high": -0.00846410183614859,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.25097959564591055,
          "alwaysReached": 0.5042642772319983,
          "random": 0.3300500226658549
        },
        "buyHoldReturn": 0.07095249761357714
      }
    },
    {
      "n": 9263,
      "brier": 0.26018062030730726,
      "ece": 0.1227314187076328,
      "meanEdge": -0.003335750382489687,
      "horizon": 60,
      "target": 0.1,
      "metric": "end_above",
      "brierSkillScore": -0.09951359674940163,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.013355173943329112,
        "high": 0.00705385232388456,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.23663247191895068,
          "alwaysReached": 0.6148116161070928,
          "random": 0.32987025259468195
        },
        "buyHoldReturn": 0.07095249761357714
      }
    },
    {
      "n": 9263,
      "brier": 0.261231686169447,
      "ece": 0.09254444431253434,
      "meanEdge": -0.0017454062239468744,
      "horizon": 60,
      "target": -0.1,
      "metric": "touch",
      "brierSkillScore": -0.07483532599425446,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.009989628992506166,
        "high": 0.006387621600618389,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.24304345033300792,
          "alwaysReached": 0.5375148440030227,
          "random": 0.337233656294596
        },
        "buyHoldReturn": 0.07095249761357714
      }
    },
    {
      "n": 9263,
      "brier": 0.2300525788879999,
      "ece": 0.08135377069535235,
      "meanEdge": -0.028274858912334163,
      "horizon": 60,
      "target": -0.05,
      "metric": "touch",
      "brierSkillScore": -0.049679245564806074,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.035730459947838286,
        "high": -0.020946975395425588,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.21916464468554334,
          "alwaysReached": 0.3308863219259419,
          "random": 0.33482849404939474
        },
        "buyHoldReturn": 0.07095249761357714
      }
    },
    {
      "n": 9263,
      "brier": 0.15833197343462538,
      "ece": 0.0840476594202266,
      "meanEdge": -0.060024827800081657,
      "horizon": 60,
      "target": 0.05,
      "metric": "touch",
      "brierSkillScore": -0.07804682612368041,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.06899001442468561,
        "high": -0.05094299599668856,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.1468692913868479,
          "alwaysReached": 0.17899168735830726,
          "random": 0.33230922622855863
        },
        "buyHoldReturn": 0.07095249761357714
      }
    },
    {
      "n": 9263,
      "brier": 0.2395968921933793,
      "ece": 0.08426553373325339,
      "meanEdge": -0.05007908680211875,
      "horizon": 60,
      "target": 0.1,
      "metric": "touch",
      "brierSkillScore": -0.05397451053081803,
      "verdict": "no_skill",
      "edgeCi": {
        "low": -0.062117251110963355,
        "high": -0.03774376675421488,
        "uncertainty": "lower_bound"
      },
      "baselines": {
        "brier": {
          "baseRate": 0.22732702717137818,
          "alwaysReached": 0.3570117672460326,
          "random": 0.33084595540874
        },
        "buyHoldReturn": 0.07095249761357714
      }
    }
  ]
}

export const PERFORMANCE_META = {
  "datasetVersion": "rederive-2026-09-08",
  "modelVersion": "model-v1",
  "featureVersion": "features-v1",
  "computedAt": "2026-09-11T07:18:30.048Z",
  "dataAsOf": "2026-09-04",
  "stale": true
}
