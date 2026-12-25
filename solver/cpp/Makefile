CXX ?= g++
FLAGS = -std=c++20 -O3 -march=native -Wall -pthread
all: ../build/bin/access ../build/bin/search
../build/bin/%: %.cpp
	@mkdir -p ../build/bin
	$(CXX) $(FLAGS) $< -o $@
