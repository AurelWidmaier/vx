# Erzeugt crates/vx-core/fixtures/input-transforms.json: Referenzwerte (colour-science 0.4.7, BSD) für
# vx_core::input_transform. Aufruf: python -I scripts/gen-input-transform-fixture.py > crates/vx-core/fixtures/input-transforms.json
import json, sys, warnings
warnings.filterwarnings("ignore")
import numpy as np
import colour
from colour.models import (log_decoding_SLog3, log_decoding_SLog2, log_decoding_VLog,
    log_decoding_CanonLog2, log_decoding_CanonLog3, log_decoding_ARRILogC3, log_decoding_ARRILogC4,
    log_decoding_DJIDLog, log_decoding_FLog, log_decoding_FLog2, log_decoding_NLog,
    log_decoding_AppleLogProfile, oetf_inverse_BT2100_HLG, eotf_ST2084, eotf_sRGB, RGB_COLOURSPACES)

# (id, Domäne, Dekodierer, Farbraum)
P = [
 ("slog3-sgamut3cine","code",lambda x: log_decoding_SLog3(x),"S-Gamut3.Cine"),
 ("slog3-sgamut3","code",lambda x: log_decoding_SLog3(x),"S-Gamut3"),
 ("slog2-sgamut","code",lambda x: log_decoding_SLog2(x),"S-Gamut"),
 ("vlog-vgamut","code",lambda x: log_decoding_VLog(x),"V-Gamut"),
 ("clog2-cinemagamut","code",lambda x: log_decoding_CanonLog2(x),"Cinema Gamut"),
 ("clog3-cinemagamut","code",lambda x: log_decoding_CanonLog3(x),"Cinema Gamut"),
 ("logc3-awg3","code",lambda x: log_decoding_ARRILogC3(x),"ARRI Wide Gamut 3"),
 ("logc4-awg4","code",lambda x: log_decoding_ARRILogC4(x),"ARRI Wide Gamut 4"),
 ("dlog-dgamut","code",lambda x: log_decoding_DJIDLog(x),"DJI D-Gamut"),
 ("flog-fgamut","code",lambda x: log_decoding_FLog(x),"F-Gamut"),
 ("flog2-fgamut","code",lambda x: log_decoding_FLog2(x),"F-Gamut"),
 ("nlog-ngamut","code",lambda x: log_decoding_NLog(x),"N-Gamut"),
 ("applelog-rec2020","signal",lambda x: log_decoding_AppleLogProfile(x),"ITU-R BT.2020"),
 ("hlg-rec2020","signal",lambda x: oetf_inverse_BT2100_HLG(x)/oetf_inverse_BT2100_HLG(0.75),"ITU-R BT.2020"),
 ("pq-rec2020","signal",lambda x: eotf_ST2084(x)/203.0,"ITU-R BT.2020"),
]
codes = sorted(set(list(range(0,1024,31))+[64,95,128,171,400,408,420,433,470,512,602,940,1023]))
out = {"generator":"colour-science "+colour.__version__, "profiles":[]}
bt709 = RGB_COLOURSPACES["ITU-R BT.709"]
for pid, dom, f, cs in P:
    space = RGB_COLOURSPACES[cs]
    m = colour.RGB_to_RGB(np.eye(3), space, bt709, chromatic_adaptation_transform=None).T  # Zeilen
    if dom == "code":
        xs = [c/1023 for c in codes]
    else:
        xs = [i/32 for i in range(33)]
    ys = [float(f(np.float64(x))) for x in xs]
    out["profiles"].append({"id":pid,"domain":dom,"gamut":cs,
        "primaries":[list(map(float,p)) for p in space.primaries],"whitepoint":list(map(float,space.whitepoint)),
        "toRec709":[list(map(float,r)) for r in m],"samples":[[x,y] for x,y in zip(xs,ys)]})
json.dump(out, sys.stdout, indent=1)
