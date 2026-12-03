#!/bin/bash
cd /tmp/accept/d21
TAG=a- SCRIPT=/tmp/accept/d21/script.json ./run.sh stage
TAG=b- SCRIPT=/tmp/accept/d21/scriptB.json ./run.sh stage
