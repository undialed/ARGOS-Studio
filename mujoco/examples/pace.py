# Your own gait: which leg steps when
from argos import *

# How far ahead each leg is, 0 to 1.
# Legs with the same number step together.
stand(0.5)
gait(5, FL=0, RR=0.1, FR=0.5, RL=0.6,
     step=0.5, lift=30)
trot(4, step=0.5, turn=15)
stand(1)
