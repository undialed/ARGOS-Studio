# Thrust: crouch, push off, land
from argos import *

def hop(up):
    body(0.5, height=25 - up)   # crouch
    thrust(0.12, up=up)
    body(0.12, height=-20)      # legs ready to land
    body(0.3, height=-50)       # soak it up
    stand(0.5)

for up in (50, 65, 80):
    hop(up)
